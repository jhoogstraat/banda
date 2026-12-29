package api

import (
	"context"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// SetView changes what the request sets of the caller's own view.
func (s *Service) SetView(ctx context.Context, req *bandav1.SetViewRequest) (*emptypb.Empty, error) {
	by, id := user(ctx), req.ThreadId
	t, err := s.store.Get(ctx, id)
	if err == nil && req.Read {
		err = s.store.MarkRead(ctx, by, id)
	}
	var until *time.Time
	if err == nil && req.SnoozedUntil != nil {
		if u := req.SnoozedUntil.AsTime(); u.After(time.Now()) {
			until = &u
		}
		err = s.store.SetSnooze(ctx, by, id, until)
	}
	if err == nil && req.Settled != nil {
		err = s.store.SetSettled(ctx, by, id, *req.Settled)
	}
	if err != nil {
		return nil, err
	}
	s.touched(id, by)
	if t.CheckOwner(by) != nil || req.SnoozedUntil == nil && req.Settled == nil {
		return &emptypb.Empty{}, nil
	}
	// The owner's choice is for the environment too.
	how := ""
	if until != nil {
		how = "snoozed"
	}
	if req.GetSettled() {
		how = "settled"
	}
	s.park(ctx, id, how)
	if req.Settled != nil {
		s.expire(ctx, id) // when it was suspended already; else suspend does it
	}
	return &emptypb.Empty{}, nil
}

func (s *Service) Push(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	t, err := s.owned(ctx, req.ThreadId)
	if err != nil {
		return nil, err
	}
	if t.RepoURL == "" {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "the thread has no repository to push to")
	}
	if !s.send(t.ID, command(&bandav1.Push{})) {
		return nil, errNotRunning
	}
	return &emptypb.Empty{}, nil
}
