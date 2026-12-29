package api

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"
	"sync/atomic"

	"connectrpc.com/connect/v2"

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
