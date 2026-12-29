package api

import (
	"context"
	"maps"
	"math"
	"slices"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
)

func (s *Service) WatchThread(ctx context.Context, req *bandav1.WatchThreadRequest, stream bandav1connect.ThreadServiceWatchThreadServerStream) error {
	w := s.watch(req.ThreadId, user(ctx))
	defer s.unwatch(req.ThreadId, w)

	// Subscribe before replaying so nothing falls in between; skip duplicates.
	shown, err := s.GetThread(ctx, &bandav1.ThreadRef{ThreadId: req.ThreadId})
	if err == nil {
		err = stream.Send(&bandav1.WatchThreadResponse{Thread: shown})
	}
	if err != nil {
		return err
	}
	show := func() error {
		t, err := s.GetThread(ctx, &bandav1.ThreadRef{ThreadId: req.ThreadId})
		if err != nil || proto.Equal(t, shown) {
			return err
		}
		shown = t
		return stream.Send(&bandav1.WatchThreadResponse{Thread: t})
	}
	last := req.AfterSeq
	var stored []*bandav1.Event
	if last == 0 && req.Tail > 0 {
		stored, err = s.store.Before(ctx, req.ThreadId, math.MaxInt64, int(req.Tail))
		if err == nil && len(stored) > 0 && stored[0].Seq > 1 {
			for _, kind := range []string{"planChanged", "slashCommands"} {
				var latest []*bandav1.Event
				if latest, err = s.store.LatestOf(ctx, req.ThreadId, stored[0].Seq, 1, kind); err != nil {
					break
				}
				for _, e := range latest {
					e.Context = true
				}
				stored = append(latest, stored...)
			}
		}
	} else {
		stored, err = s.store.Events(ctx, req.ThreadId, last)
	}
	if err != nil {
		return err
	}
	for _, e := range stored {
		if err := stream.Send(&bandav1.WatchThreadResponse{Event: slim(e)}); err != nil {
			return err
		}
		if !e.Context {
			last = e.Seq
		}
	}
	// catchUp sends the stored events after last.
	catchUp := func() error {
		missed, err := s.store.Events(ctx, req.ThreadId, last)
		for _, m := range missed {
			if err == nil {
				err = stream.Send(&bandav1.WatchThreadResponse{Event: slim(m)})
			}
			last = m.Seq
		}
		return err
	}
	deliver := func(e *bandav1.Event) error {
		if e.Seq != 0 && e.Seq <= last {
			return nil
		}
		if e.Seq > last+1 { // missed some (concurrent updates broadcast out of order, or it fell behind)
			return catchUp()
		}
		if e.Seq != 0 {
			last = e.Seq
		}
		return stream.Send(&bandav1.WatchThreadResponse{Event: slim(e)})
	}
	tick := time.NewTicker(s.Keepalive)
	defer tick.Stop()
	var due <-chan time.Time // when to look at the thread again
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
			if err := stream.Send(&bandav1.WatchThreadResponse{}); err != nil {
				return err
			}
			if err := show(); err != nil { // what no wake told, e.g. an overlap that went away
				return err
			}
		case <-w.dirty:
			if due == nil {
				due = time.After(threadDelay)
			}
		case <-due:
			due = nil
			if err := show(); err != nil {
				return err
			}
		case e := <-w.events:
			if err := deliver(e); err != nil {
				return err
			}
		case <-w.behind:
			// Events didn't fit: the ephemeral ones are lost, the stored ones are in the store.
			// What did fit comes first, so deltas don't land after their text.
			for drained := false; !drained; {
				select {
				case e := <-w.events:
					err = deliver(e)
				default:
					drained, err = true, catchUp()
				}
				if err != nil {
					return err
				}
			}
		}
	}
}

// signal wakes a loop that waits for it; waking twice is waking once.
type signal chan struct{}

func (s signal) wake() {
	select {
	case s <- struct{}{}:
	default:
	}
}

// threadWatcher is one WatchThread stream.
type threadWatcher struct {
	user   string
	events chan *bandav1.Event
	behind signal // an event didn't fit into events
	dirty  signal // the thread may have changed, for this user
}

// threadDelay coalesces the changes of a thread into one that viewers get.
const threadDelay = 200 * time.Millisecond

// watch subscribes to a thread's events as user. Everyone, the new watcher
// included, then gets the current presence.
func (s *Service) watch(id, user string) *threadWatcher {
	w := &threadWatcher{user, make(chan *bandav1.Event, s.WatchBuffer), make(signal, 1), make(signal, 1)}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.watchers[id] == nil {
		s.watchers[id] = map[*threadWatcher]struct{}{}
	}
	s.watchers[id][w] = struct{}{}
	s.broadcastLocked(id, []*bandav1.Event{s.presence(id)})
	s.presenceChanged()
	return w
}

func (s *Service) unwatch(id string, w *threadWatcher) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.watchers[id], w)
	if len(s.watchers[id]) == 0 {
		delete(s.watchers, id)
	}
	if slices.Contains(s.present(id), w.user) {
		return // another tab of the same user is still here
	}
	s.broadcastLocked(id, []*bandav1.Event{s.presence(id)})
	s.presenceChanged()
}

// present are the users with the thread open, sorted. Callers hold mu.
func (s *Service) present(id string) []string {
	users := map[string]bool{}
	for w := range s.watchers[id] {
		users[w.user] = true
	}
	return slices.Sorted(maps.Keys(users))
}

// presence is the ephemeral PresenceChanged event for a thread. Callers hold mu.
func (s *Service) presence(id string) *bandav1.Event {
	return &bandav1.Event{ThreadId: id, Time: timestamppb.Now(), Actor: "system",
		Kind: &bandav1.Event_PresenceChanged{PresenceChanged: &bandav1.PresenceChanged{UserIds: s.present(id)}}}
}

func (s *Service) SendTyping(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	s.broadcast(req.ThreadId, []*bandav1.Event{{ThreadId: req.ThreadId, Time: timestamppb.Now(), Actor: user(ctx),
		Kind: &bandav1.Event_Typing{Typing: &emptypb.Empty{}}}})
	return &emptypb.Empty{}, nil
}

// broadcast fans events out. A watcher that cannot keep up misses them and
// catches up from the store.
// ponytail: in-memory fan-out, single API replica; Postgres LISTEN/NOTIFY for more.
func (s *Service) broadcast(id string, events []*bandav1.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.inboxChanged(id, events)
	s.broadcastLocked(id, events)
	s.reportToParent(id, events)
}

func (s *Service) broadcastLocked(id string, events []*bandav1.Event) {
	changed := slices.ContainsFunc(events, changesThread)
	for w := range s.watchers[id] {
		for _, e := range events {
			select {
			case w.events <- e:
			default:
				w.behind.wake()
			}
		}
		if changed {
			w.dirty.wake()
		}
	}
}

// changesThread: a stored event may come with a change of the thread, unless
// it is one of the many of a running turn.
func changesThread(e *bandav1.Event) bool {
	switch e.Kind.(type) {
	case *bandav1.Event_AgentText, *bandav1.Event_AgentThinking, *bandav1.Event_ToolCall, *bandav1.Event_ToolResult,
		*bandav1.Event_PlanChanged, *bandav1.Event_SlashCommands:
		return false
	}
	return e.Seq != 0
}
