package api

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// terminalKey is how the target's runner is keyed in runners and terminals.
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
		effect, err := s.apply(ctx, key, thread.Wake{By: user(ctx)})
		if err != nil {
			return err
		}
		s.do(ctx, key, effect)
	}
	return s.terminal(ctx, key, open, stream.Send)
}

// terminal opens a terminal on the runner connected as key and streams its
// output until it exits or the client goes away.
func (s *Service) terminal(ctx context.Context, key string, open *bandav1.TerminalOpen, send func(*bandav1.TerminalOutput) error) error {
	if err := s.waitRunner(ctx, key, func(why string) error { return send(&bandav1.TerminalOutput{Waiting: why}) }); err != nil {
		return err
	}

	// A new terminal replaces the previous one, whose stream then ends.
	ch := make(chan *bandav1.TerminalOutput, 64)
	s.mu.Lock()
	if old := s.terminals[key]; old != nil {
		close(old)
	}
	s.terminals[key] = ch
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		mine := s.terminals[key] == ch
		if mine {
			delete(s.terminals, key)
		}
		s.mu.Unlock()
		if mine { // the client went away or the terminal ended
			s.sendRunner(key, &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_TerminalClose{TerminalClose: &emptypb.Empty{}}})
		}
	}()
	if !s.sendRunner(key, &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_TerminalOpen{TerminalOpen: open}}) {
		return errNotRunning
	}

	tick := time.NewTicker(s.Keepalive)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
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

// closeTerminal ends key's terminal stream, if any. s.mu must be held.
func (s *Service) closeTerminal(key string) {
	if term := s.terminals[key]; term != nil {
		close(term)
		delete(s.terminals, key)
	}
}

func (s *Service) WriteTerminal(ctx context.Context, req *bandav1.WriteTerminalRequest) (*emptypb.Empty, error) {
	key, _, err := s.terminalKey(ctx, req.Target)
	if err != nil {
		return nil, err
	}
	if !s.sendRunner(key, &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_TerminalInput{TerminalInput: req.Input}}) {
		return nil, errNotRunning
	}
	return &emptypb.Empty{}, nil
}

// waitRunner waits for the runner connected as key to connect, telling
// waiting what its environment waits on every StartPoll (see
// sandbox.Waiting). It fails with the reason once the environment can't
// start, or StartDeadline after it began waiting: the thread's own start ends
// by its watch, and a login environment has no other.
func (s *Service) waitRunner(ctx context.Context, key string, waiting func(string) error) error {
	deadline, last := time.Now().Add(s.StartDeadline), ""
	for next := time.Now(); ; {
		s.mu.Lock()
		_, ok := s.runners[key]
		s.mu.Unlock()
		if ok {
			return nil
		}
		if time.Now().After(next) {
			next = time.Now().Add(s.StartPoll)
			var why string
			var failed bool
			var err error
			if u, login := strings.CutPrefix(key, loginPrefix); login {
				why, failed, err = s.sandboxes.WaitingLogin(ctx, u)
			} else {
				why, failed, err = s.sandboxes.Waiting(ctx, key, true)
			}
			if err != nil {
				return err
			}
			if failed {
				return connect.NewError(connect.CodeFailedPrecondition, why)
			}
			last = or(why, last)
			if time.Now().After(deadline) {
				return connect.NewError(connect.CodeFailedPrecondition, s.tooLong(last))
			}
			if err := waiting(or(why, "Starting the environment…")); err != nil {
				return err
			}
		}
		select {
		case <-ctx.Done():
			return errNotRunning
		case <-time.After(500 * time.Millisecond):
		}
	}
}
