package api

import (
	"context"
	"math"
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
	var shown *bandav1.Thread
	show := func() error {
		t, err := s.GetThread(ctx, &bandav1.ThreadRef{ThreadId: req.ThreadId})
		if err != nil || proto.Equal(t, shown) {
			return err
		}
		shown = t
		return stream.Send(&bandav1.WatchThreadResponse{Thread: t})
	}
	if err := show(); err != nil {
		return err
	}
	var now *bandav1.Live
	showLive := func() error {
		l := s.goingOn(req.ThreadId)
		if proto.Equal(l, now) {
			return nil
		}
		now = l
		return stream.Send(&bandav1.WatchThreadResponse{Event: ephemeral(req.ThreadId, "system", l)})
	}
	last := req.AfterSeq
	var stored []*bandav1.Event
	var err error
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
	if err := showLive(); err != nil {
		return err
	}
	repair := time.NewTicker(s.Keepalive)
	defer repair.Stop()
	var due <-chan time.Time // when to look at the thread again
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-repair.C: // what no wake told, e.g. an overlap that went away
			w.dirty.wake()
		case <-w.dirty:
			if err := showLive(); err != nil {
				return err
			}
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

// threadDelay coalesces the changes of a thread into one that viewers get.
const threadDelay = 200 * time.Millisecond

func (s *Service) SendTyping(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	s.broadcast(req.ThreadId, &bandav1.Event{ThreadId: req.ThreadId, Time: timestamppb.Now(), Actor: user(ctx),
		Kind: &bandav1.Event_Typing{Typing: &emptypb.Empty{}}})
	return &emptypb.Empty{}, nil
}
