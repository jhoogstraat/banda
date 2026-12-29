package api

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
)

// Web push alerts people whether Banda is open or not: each user with a
// subscription has a watcher of their inbox here, as a tab would, and what
// changed between its snapshots (alerts) goes to all their devices. An open
// tab shows it too, which the device collapses into one (web/src/lib/show.ts):
// what a tab last said of itself never decides whether an alert is sent.
// Someone on the alert's page (ReportActive) needs none, so theirs is held
// for activeFor and sent if they touched nothing since and it still waits. Notifications carry the action and the thread's title,
// encrypted to the browser: never prompts, agent text, tool inputs or diffs.
// The phone app is one more device, reached through Expo instead (expopush.go).

var (
	// activeFor is how long a ReportActive counts. Tabs report every 15 s while used.
	activeFor = time.Minute
	// pushRetries are the waits before trying a push again that its service
	// didn't take for now.
	pushRetries = []time.Duration{2 * time.Second, 15 * time.Second, time.Minute}
)

// PushWait makes every wait of web push d. Only for tests; call it before serving.
func PushWait(d time.Duration) { activeFor, pushRetries = d, []time.Duration{d, d, d} }

var alertKinds = []string{"asks", "done", "mention", "login"}

type activity struct {
	path  string
	until time.Time
}

// StartPush starts the watchers of everyone with a subscription. Their first
// snapshots are the baseline: alerts from before a restart aren't repeated.
func (s *Service) StartPush(ctx context.Context) error {
	if s.WebPush == nil {
		return nil
	}
	subs, err := s.store.PushSubscriptions(ctx, "")
	if err != nil {
		return err
	}
	for _, sub := range subs {
		s.watchPush(ctx, sub.UserID)
	}
	return nil
}

// watchPush starts the user's watcher unless it runs.
// ponytail: a watcher runs until the API stops, even after its user's last
// subscription goes; a few queries per change of theirs.
func (s *Service) watchPush(ctx context.Context, u string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pushWatchers[u] {
		return
	}
	s.pushWatchers[u] = true
	ctx = WithUser(context.WithoutCancel(ctx), u)
	go func() {
		names, login := map[string]string{}, false
		var threads map[string]*bandav1.Thread // the list so far; nil until the first
		for {
			err := s.follow(ctx, &list{user: u}, func(res *bandav1.WatchThreadsResponse) error {
				addNames(names, res)
				if threads != nil {
					s.pushAlerts(ctx, u, alerts(threads, login, res, nameIn(names), time.Now()))
				}
				if res.All {
					threads = map[string]*bandav1.Thread{}
				}
				for _, t := range res.Threads {
					threads[t.Id] = t
				}
				for _, id := range res.Gone {
					delete(threads, id)
				}
				if res.LoginNeeded != nil {
					login = *res.LoginNeeded
				}
				return nil
			})
			slog.Error("push watcher", "user", u, "err", err) // the database is away: try again, alerts since then still come
			time.Sleep(time.Second)
		}
	}()
}

func addNames(names map[string]string, res *bandav1.WatchThreadsResponse) {
	for _, u := range res.GetUsers() {
		names[u.Id] = u.Name
	}
}

// nameIn names users as the web client does.
func nameIn(names map[string]string) func(string) string {
	return func(id string) string { return cmp.Or(names[id], id) }
}

// pushAlerts sends each alert to the user's devices that want its kind,
// holding those whose page they are on.
func (s *Service) pushAlerts(ctx context.Context, u string, msgs []pushMessage) {
	var now []pushMessage
	for _, m := range msgs {
		if s.onPage(u, m.Href) {
			go s.pushHeld(ctx, u, m)
		} else {
			now = append(now, m)
		}
	}
	s.pushDevices(ctx, u, now)
}

// pushHeld sends m after activeFor, unless its page was used since or it no
// longer waits. An API restart meanwhile loses it.
func (s *Service) pushHeld(ctx context.Context, u string, m pushMessage) {
	time.Sleep(activeFor)
	if s.onPage(u, m.Href) {
		return
	}
	names := map[string]string{}
	res, err := s.news(ctx, &list{user: u, all: true})
	addNames(names, res)
	if err != nil {
		slog.Error("held push", "user", u, "err", err) // sent all the same: rather one too many
	} else if !slices.ContainsFunc(alerts(nil, false, res, nameIn(names), time.Now()),
		func(o pushMessage) bool { return o.Href == m.Href && o.Title == m.Title }) {
		return
	}
	s.pushDevices(ctx, u, []pushMessage{m})
}

func (s *Service) pushDevices(ctx context.Context, u string, msgs []pushMessage) {
	if len(msgs) == 0 {
		return
	}
	subs, err := s.store.PushSubscriptions(ctx, u)
	if err != nil {
		slog.Error("push subscriptions", "user", u, "err", err)
		return
	}
	for _, m := range msgs {
		for _, sub := range subs {
			if !slices.Contains(sub.Kinds, m.Kind) {
				continue
			}
			go func() {
				err := s.pushTo(ctx, sub, m)
				for _, wait := range pushRetries {
					if !errors.Is(err, errRetry) {
						return
					}
					time.Sleep(wait)
					if !s.stillSubscribed(ctx, sub) {
						return
					}
					err = s.pushTo(ctx, sub, m)
				}
			}()
		}
	}
}

// stillSubscribed is whether sub is still the user's: its phone may have been
// signed out since, and be someone else's by now.
func (s *Service) stillSubscribed(ctx context.Context, sub store.PushSubscription) bool {
	subs, err := s.store.PushSubscriptions(ctx, sub.UserID)
	return err == nil && slices.ContainsFunc(subs, func(o store.PushSubscription) bool {
		return o.Endpoint == sub.Endpoint && o.AppSession == sub.AppSession
	})
}

// pushTo sends m to one subscription, forgetting it once its push service does.
func (s *Service) pushTo(ctx context.Context, sub store.PushSubscription, m pushMessage) error {
	var err error
	if !expoToken.MatchString(sub.Endpoint) {
		err = s.WebPush.send(ctx, sub.Endpoint, sub.P256dh, sub.Auth, m)
	} else if s.ExpoPush {
		err = sendExpo(ctx, sub.Endpoint, m)
	} else {
		err = errExpoOff // subscribed while it was on
	}
	if errors.Is(err, errGone) {
		err = s.store.DeletePushSubscription(ctx, sub.Endpoint, "")
		if err == nil {
			err = errGone
		}
	}
	if err != nil {
		slog.Warn("push", "user", sub.UserID, "host", hostOf(sub.Endpoint), "err", err)
	}
	return err
}

// onPage is whether u uses path in some tab. A thread's page must also still
// be streaming it: a tab that is gone may not have said so.
func (s *Service) onPage(u, path string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	on := false
	for tab, a := range s.active[u] {
		if time.Now().After(a.until) {
			delete(s.active[u], tab)
			continue
		}
		on = on || a.path == path
	}
	id, thread := strings.CutPrefix(path, "/t/")
	return on && (!thread || slices.Contains(s.present(id), u))
}

func (s *Service) ReportActive(ctx context.Context, req *bandav1.ReportActiveRequest) (*emptypb.Empty, error) {
	u := user(ctx)
	s.mu.Lock()
	defer s.mu.Unlock()
	if req.Path == "" {
		delete(s.active[u], req.Tab)
		return &emptypb.Empty{}, nil
	}
	if s.active[u] == nil {
		s.active[u] = map[string]activity{}
	}
	s.active[u][req.Tab] = activity{path: req.Path, until: time.Now().Add(activeFor)}
	return &emptypb.Empty{}, nil
}

func (s *Service) PushSubscribe(ctx context.Context, req *bandav1.PushSubscribeRequest) (*emptypb.Empty, error) {
	if strings.HasPrefix(req.Endpoint, "Expo") {
		if !s.ExpoPush {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errExpoOff.Error())
		}
		if !expoToken.MatchString(req.Endpoint) || len(req.P256Dh) != 0 || len(req.Auth) != 0 {
			return nil, connect.NewError(connect.CodeInvalidArgument, "not an Expo push token")
		}
		if appSession(ctx) == "" { // it would outlive the phone's sign-in
			return nil, connect.NewError(connect.CodePermissionDenied, "only the signed-in app subscribes its phone")
		}
	} else {
		if s.WebPush == nil {
			return nil, connect.NewError(connect.CodeUnavailable, "push is off on this Banda")
		}
		if err := checkEndpoint(req.Endpoint); err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, err.Error())
		}
		if len(req.P256Dh) != 65 || len(req.Auth) != 16 {
			return nil, connect.NewError(connect.CodeInvalidArgument, "not a push subscription's keys")
		}
	}
	kinds := []string{}
	for _, k := range req.Kinds {
		if slices.Contains(alertKinds, k) && !slices.Contains(kinds, k) {
			kinds = append(kinds, k)
		}
	}
	u := user(ctx)
	if err := s.store.SetUser(ctx, u, nil); err != nil {
		return nil, err
	}
	if err := s.store.PutPushSubscription(ctx, store.PushSubscription{Endpoint: req.Endpoint, UserID: u, P256dh: req.P256Dh, Auth: req.Auth, Kinds: kinds, AppSession: appSession(ctx)}); err != nil {
		return nil, err
	}
	s.watchPush(ctx, u)
	return &emptypb.Empty{}, nil
}

func (s *Service) PushUnsubscribe(ctx context.Context, req *bandav1.PushEndpoint) (*emptypb.Empty, error) {
	return &emptypb.Empty{}, s.store.DeletePushSubscription(ctx, req.Endpoint, user(ctx))
}

func (s *Service) PushTest(ctx context.Context, req *bandav1.PushEndpoint) (*emptypb.Empty, error) {
	subs, err := s.store.PushSubscriptions(ctx, user(ctx))
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(subs, func(p store.PushSubscription) bool { return p.Endpoint == req.Endpoint })
	if i < 0 {
		return nil, connect.NewError(connect.CodeNotFound, "this device has no subscription: enable notifications again")
	}
	err = s.pushTo(ctx, subs[i], pushMessage{Title: "Notifications work", Body: "Banda reaches this device while it is closed.", Href: "/settings", Kind: "test"})
	if errors.Is(err, errGone) {
		return nil, connect.NewError(connect.CodeNotFound, "the push service dropped this device's subscription: enable notifications again")
	} else if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, err.Error())
	}
	return &emptypb.Empty{}, nil
}
