package api

import (
	"context"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// terminalKey is how the target's runner is keyed in Service.lives.
// Only a thread's owner may use its terminal; a login terminal is the caller's own.
func (s *Service) terminalKey(ctx context.Context, target *bandav1.TerminalTarget) (string, store.Thread, error) {
	switch k := target.GetKind().(type) {
	case *bandav1.TerminalTarget_ThreadId:
		t, err := s.owned(ctx, k.ThreadId)
		return k.ThreadId, t, err
	case *bandav1.TerminalTarget_Login:
		return loginKey(user(ctx)), store.Thread{}, nil
	}
	return "", store.Thread{}, connect.NewError(connect.CodeInvalidArgument, "a terminal needs a target")
}

// OpenTerminal streams the runner's terminal output. Terminal bytes pass
// through here and are never logged or stored.
func (s *Service) OpenTerminal(ctx context.Context, req *bandav1.OpenTerminalRequest, stream bandav1connect.ThreadServiceOpenTerminalServerStream) error {
	key, t, err := s.terminalKey(ctx, req.Target)
	if err != nil {
		return err
	}
	open := &bandav1.TerminalOpen{Cols: req.Cols, Rows: req.Rows, Command: req.Command}
	if login, ok := req.Target.Kind.(*bandav1.TerminalTarget_Login); ok {
		if open.Command, ok = loginCommands[login.Login]; !ok { // nothing else runs in a login environment
			return connect.NewError(connect.CodeInvalidArgument, "unknown action")
		}
		u := user(ctx)
		s.loginUsed(u)
		defer s.loginUsed(u)
		if err := s.startLogin(ctx, u); err != nil {
			return err
		}
	} else if t.Status == thread.Suspended {
		if _, err := s.Wake(ctx, &bandav1.ThreadRef{ThreadId: key}); err != nil {
			return err
		}
	}
	return s.terminal(ctx, key, open, stream.Send)
}

// terminal opens a terminal on the runner connected as key and streams its
// output until it exits or the client goes away.
func (s *Service) terminal(ctx context.Context, key string, open *bandav1.TerminalOpen, send func(*bandav1.TerminalOutput) error) error {
	r, err := s.waitRunner(ctx, key, func(why string) error { return send(&bandav1.TerminalOutput{Waiting: why}) })
	if err != nil {
		return err
	}

	// A new terminal replaces the previous one, whose stream then ends.
	ch := make(chan *bandav1.TerminalOutput, 64)
	s.mu.Lock()
	if r.term != nil {
		close(r.term)
	}
	r.term = ch
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		mine := r.term == ch
		if mine {
			r.term = nil
		}
		s.mu.Unlock()
		if mine { // the client went away or the terminal ended
			r.send(terminalClose)
		}
	}()
	if !r.send(command(open)) {
		return errNotRunning
	}

	tick := time.NewTicker(s.Keepalive)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-r.done: // the terminal died with the runner
			return nil
		case <-tick.C:
			if err := send(&bandav1.TerminalOutput{}); err != nil {
				return err
			}
		case o, ok := <-ch:
			if !ok {
				return nil
			}
			if err := send(&bandav1.TerminalOutput{Data: o.Data, Exited: o.Exited}); err != nil || o.Exited {
				return err
			}
		}
	}
}

var terminalClose = &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_TerminalClose{TerminalClose: &emptypb.Empty{}}}

// terminalOutput hands r's output to the terminal open on it. One that is too
// slow is dropped like a lagging watcher, and its shell ended.
func (s *Service) terminalOutput(r *conn, o *bandav1.TerminalOutput) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.term == nil {
		return
	}
	select {
	case r.term <- o:
	default:
		close(r.term)
		r.term = nil
		go r.send(terminalClose)
	}
}

func (s *Service) WriteTerminal(ctx context.Context, req *bandav1.WriteTerminalRequest) (*emptypb.Empty, error) {
	key, _, err := s.terminalKey(ctx, req.Target)
	if err != nil {
		return nil, err
	}
	if !s.send(key, command(req.Input)) {
		return nil, errNotRunning
	}
	return &emptypb.Empty{}, nil
}
