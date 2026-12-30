package api

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"github.com/jhoogstraat/banda/internal/store"
)

// Who may do what: everyone signed in reads every thread (events, files,
// preview, attachments) and posts into it; the state machine decides what a
// post does. Only the owner changes how a thread runs or uses its
// environment (thread.State.CheckOwner) and answers its agent's permission
// prompts, unless they run Claude Code on an API key and trust teammates
// (thread.State.Trusts). Runners and the
// MCP server act as their thread, by its runner token.

// owned returns the thread if the caller owns it.
func (s *Service) owned(ctx context.Context, id string) (store.Thread, error) {
	t, err := s.store.Get(ctx, id)
	if err == nil {
		err = t.CheckOwner(user(ctx))
	}
	return t, err
}

// runnerThread returns the thread if token is its runner token.
func (s *Service) runnerThread(ctx context.Context, id, token string) (store.Thread, error) {
	t, err := s.store.Get(ctx, id)
	if errors.Is(err, store.ErrNotFound) || err == nil && !isRunner(t, token) {
		return t, errBadToken
	}
	return t, err
}

var errBadToken = connect.NewError(connect.CodeUnauthenticated, "unknown thread or bad token")

// isRunner reports whether token is t's runner token.
func isRunner(t store.Thread, token string) bool {
	return t.RunnerHash != "" && subtle.ConstantTimeCompare([]byte(t.RunnerHash), []byte(store.TokenHash(token))) == 1
}

// Errors maps what handlers return to what clients see; see publicError.
// It needs the user, so it goes after the auth interceptor.
func Errors() connect.ServerInterceptor {
	return func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			return publicError(ctx, spec.Procedure, next(ctx, spec, stream))
		}
	}
}

// Keepalives sends an empty message on every server stream that said nothing
// for s.Keepalive, and disables reverse-proxy buffering so small updates reach
// clients at once. It wraps the handler alone, so it goes last.
func (s *Service) Keepalives(next connect.ServerFunc) connect.ServerFunc {
	return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
		if spec.StreamType != connect.StreamTypeServer {
			return next(ctx, spec, stream)
		}
		if info, ok := connect.CallInfoForServerContext(ctx); ok {
			info.ResponseHeader().Set("X-Accel-Buffering", "no")
		}
		empty, err := protoregistry.GlobalTypes.FindMessageByName(spec.Schema.(protoreflect.MethodDescriptor).Output().FullName())
		if err != nil {
			return err
		}
		k := &keptAlive{ServerStream: stream, every: s.Keepalive}
		k.timer = time.AfterFunc(k.every, func() { k.Send(empty.New().Interface()) })
		defer k.stop()
		return next(ctx, spec, k)
	}
}

// keptAlive is a server stream that a timer sends on too, one at a time.
type keptAlive struct {
	connect.ServerStream
	every time.Duration
	timer *time.Timer
	mu    sync.Mutex
	over  bool
}

func (k *keptAlive) Send(msg any) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.over { // the timer fired as the handler returned
		return nil
	}
	err := k.ServerStream.Send(msg)
	if err == nil {
		k.timer.Reset(k.every)
	}
	return err
}

func (k *keptAlive) stop() {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.over = true
	k.timer.Stop()
}

// internalErrors counts the errors clients saw as CodeInternal (/metrics).
var internalErrors atomic.Int64

// publicError passes a *connect.Error on. Anything else, e.g. a database error,
// is logged with the call (op) and becomes a generic CodeInternal.
func publicError(ctx context.Context, op string, err error) error {
	var ce *connect.Error
	if err == nil || errors.As(err, &ce) {
		return err
	}
	if errors.Is(err, context.Canceled) { // the client went away
		return connect.NewError(connect.CodeCanceled, "canceled")
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return connect.NewError(connect.CodeDeadlineExceeded, "deadline exceeded")
	}
	internalErrors.Add(1)
	slog.Error("internal error", "op", op, "user", user(ctx), "err", err)
	return connect.NewError(connect.CodeInternal, "internal error")
}
