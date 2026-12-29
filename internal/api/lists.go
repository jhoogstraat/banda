package api

import (
	"context"
	"maps"
	"slices"
	"time"

	"google.golang.org/protobuf/proto"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/store"
)

// inboxDelay and teamDelay coalesce a burst of changes (an agent at work) into
// one message. The board shows recent threads only.
const inboxDelay, teamDelay, teamWindow = 250 * time.Millisecond, time.Second, 7 * 24 * time.Hour

// list is one WatchThreads stream, or push's own (push.go): the threads in its
// user's sidebar, or on the team's board. It reads again only the threads that
// touch marked, and sends what differs from what it sent. Every Keepalive it
// reads all of them: for what changes with time alone, and any missed mark.
type list struct {
	user string
	team bool
	poke signal

	// Guarded by Service.mu.
	marked map[string]bool // threads that may have changed
	all    bool            // any may have, and the rest of the sidebar too
	decide bool            // the decisions may have changed
	shown  map[string]*bandav1.Thread
	asking map[string]bool // threads among the decisions

	// Only its stream uses these: what it sent last.
	decisions *bandav1.Decisions
	users     []*bandav1.User
	login     *bool
}

func (w *list) mark(id string, decide bool) {
	w.marked[id] = true
	w.decide = w.decide || decide || w.asking[id]
	w.poke.wake()
}

// touch says that thread id may have changed for whoever has it open or in a
// list, and for users, who may get it into theirs. Callers hold s.mu.
func (s *Service) touch(id string, users ...string) {
	for w := range s.lists {
		if w.team || w.shown[id] != nil || w.asking[id] || slices.Contains(users, w.user) {
			w.mark(id, false)
		}
	}
	if l := s.lives[id]; l != nil {
		for w := range l.watchers {
			w.dirty.wake()
		}
	}
}

// touched is touch for callers without s.mu.
func (s *Service) touched(id string, users ...string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.touch(id, users...)
}

// touchAll has every list and open thread of user's ("": everyone's) read
// again: their login changed, and with it what teammates may do.
func (s *Service) touchAll(user string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for w := range s.lists {
		if user == "" || w.user == user {
			w.all = true
			w.poke.wake()
		}
	}
	for _, l := range s.lives {
		for w := range l.watchers {
			if user == "" || w.user == user {
				w.dirty.wake()
			}
		}
	}
}

// changed marks the thread t, whose change stored events, in the lists it is or
// may now be in: its owner's, the one of who is offered it, and those that may
// decide on its requests.
func (s *Service) changed(t store.Thread, events []*bandav1.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	renamed := slices.ContainsFunc(events, func(e *bandav1.Event) bool { return e.GetThreadRenamed() != nil })
	asks := len(t.Permissions) > 0 || t.Requests > 0
	for w := range s.lists {
		mine := w.user == t.OwnerID || w.user == t.HandoffTo
		if decides := asks && (mine || t.Trusted); decides || mine || w.team || w.shown[t.ID] != nil || w.asking[t.ID] {
			w.mark(t.ID, decides)
		}
		if renamed { // its sub-threads and forks show its title
			w.all = true
			w.poke.wake()
		}
	}
}

func (s *Service) WatchThreads(ctx context.Context, req *bandav1.WatchThreadsRequest, stream bandav1connect.ThreadServiceWatchThreadsServerStream) error {
	u := user(ctx)
	s.mu.Lock()
	met := s.met[u]
	s.met[u] = true
	s.mu.Unlock()
	if !met {
		s.touchAll("") // others need their name
	}
	return s.follow(ctx, &list{user: u, team: req.Team}, stream.Send)
}

// follow sends all of w first and then what changes, until ctx ends.
func (s *Service) follow(ctx context.Context, w *list, send func(*bandav1.WatchThreadsResponse) error) error {
	w.poke, w.marked, w.all = make(signal, 1), map[string]bool{}, true
	s.mu.Lock()
	s.lists[w] = struct{}{}
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.lists, w)
		s.mu.Unlock()
	}()
	delay := inboxDelay
	if w.team {
		delay = teamDelay
	}
	repair := time.NewTicker(s.Keepalive)
	defer repair.Stop()
	for {
		res, err := s.news(ctx, w)
		if err == nil && proto.Size(res) > 0 {
			err = send(res)
		}
		if err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return nil
		case <-repair.C:
			s.mu.Lock()
			w.all = true
			s.mu.Unlock()
		case <-w.poke:
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(delay):
			}
		}
	}
}

// news is what changed in w since the last call.
func (s *Service) news(ctx context.Context, w *list) (*bandav1.WatchThreadsResponse, error) {
	s.mu.Lock()
	ids, all, decide, shown := slices.Collect(maps.Keys(w.marked)), w.all, w.all || w.decide, maps.Clone(w.shown)
	clear(w.marked)
	w.all, w.decide = false, false
	s.mu.Unlock()

	res := &bandav1.WatchThreadsResponse{All: shown == nil}
	if shown == nil {
		shown = map[string]*bandav1.Thread{}
	}
	near := map[string]bool{} // threads whose overlaps name one that changed
	read := func(ids []string) error {
		if len(ids) == 0 && !all {
			return nil
		}
		threads, err := s.listThreads(ctx, w, ids, all)
		if err != nil {
			return err
		}
		if all {
			ids = slices.Collect(maps.Keys(shown))
		}
		gone := map[string]bool{}
		for _, id := range ids {
			gone[id] = shown[id] != nil
		}
		changed := func(old, cur *bandav1.Thread) {
			for _, o := range slices.Concat(old.GetOverlaps(), cur.GetOverlaps()) {
				near[o.ThreadId] = true
			}
		}
		for _, t := range threads {
			delete(gone, t.Id)
			if old := shown[t.Id]; !proto.Equal(old, t) {
				if old.GetStatus() != t.Status || old.GetTitle() != t.Title || old.GetOwnerId() != t.OwnerId || !equal(old.GetOverlaps(), t.Overlaps) {
					changed(old, t)
				}
				res.Threads = append(res.Threads, t)
				shown[t.Id] = t
			}
		}
		for id, was := range gone {
			if was {
				changed(shown[id], nil)
				res.Gone = append(res.Gone, id)
				delete(shown, id)
			}
		}
		return nil
	}
	if err := read(ids); err != nil {
		return nil, err
	}
	if !all {
		maps.DeleteFunc(near, func(id string, _ bool) bool { return shown[id] == nil || slices.Contains(ids, id) })
		if err := read(slices.Collect(maps.Keys(near))); err != nil {
			return nil, err
		}
	}
	var err error
	if !w.team {
		err = s.sidebar(ctx, w, res, all, decide)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	w.shown, w.asking = shown, map[string]bool{}
	for _, d := range w.decisions.GetDecisions() {
		w.asking[d.Thread.Id] = true
	}
	return res, err
}

// listThreads are the threads of w as clients see them: all, or those of ids.
func (s *Service) listThreads(ctx context.Context, w *list, ids []string, all bool) ([]*bandav1.Thread, error) {
	if all {
		ids = nil
	}
	if !w.team {
		threads, err := s.store.Inbox(ctx, w.user, ids)
		return s.listed(threads), err
	}
	threads, err := s.store.Team(ctx, w.user, time.Now().Add(-teamWindow), ids)
	if err != nil {
		return nil, err
	}
	found := make([]string, len(threads))
	for i, t := range threads {
		found[i] = t.ID
	}
	overlaps, err := s.overlaps(ctx, found...)
	list := s.listed(threads)
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range list {
		t.Overlaps, t.PresentUserIds = overlaps[t.Id], s.present(t.Id)
	}
	return list, err
}

// sidebar adds what else changed in the sidebar: the decisions, the login and
// who is on the team.
func (s *Service) sidebar(ctx context.Context, w *list, res *bandav1.WatchThreadsResponse, all, decide bool) error {
	if decide {
		decisions, err := s.decisions(ctx, w.user)
		if err != nil {
			return err
		}
		if !proto.Equal(decisions, w.decisions) {
			w.decisions, res.Decisions = decisions, decisions
		}
	}
	if all {
		st, err := s.store.Settings(ctx, w.user, harness)
		if err != nil {
			return err
		}
		if needed := st.AuthMethod == "subscription" && st.LoginState == "logged_out"; w.login == nil || *w.login != needed {
			w.login, res.LoginNeeded = &needed, &needed
		}
	}
	if all {
		users, err := s.users(ctx)
		if err != nil {
			return err
		}
		if !equal(users, w.users) {
			w.users, res.Users = users, users
		}
	}
	return nil
}

func equal[M proto.Message](a, b []M) bool {
	return slices.EqualFunc(a, b, func(a, b M) bool { return proto.Equal(a, b) })
}

// decisions are the requests u can answer, with their threads.
func (s *Service) decisions(ctx context.Context, u string) (*bandav1.Decisions, error) {
	out := &bandav1.Decisions{}
	events, err := s.store.Decisions(ctx, u)
	if err != nil || len(events) == 0 {
		return out, err
	}
	var ids []string
	for _, e := range events {
		ids = append(ids, e.ThreadId)
	}
	threads, err := s.store.Threads(ctx, ids, u)
	byID := map[string]*bandav1.Thread{}
	for _, t := range threads {
		byID[t.ID] = toProto(t)
	}
	for _, e := range events {
		out.Decisions = append(out.Decisions, &bandav1.Decision{Thread: byID[e.ThreadId], Request: e})
	}
	return out, err
}
