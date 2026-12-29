package api

import (
	"cmp"
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

type userKey struct{}

// WithUser returns ctx carrying the authenticated user id, which handlers read with user.
func WithUser(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, userKey{}, id)
}

func user(ctx context.Context) string {
	id, _ := ctx.Value(userKey{}).(string)
	return id
}

// header is an http.Header or a connect.Header.
type header interface{ Get(string) string }

// BrowserAuth says who a browser's request is by, "" if nobody signed in, and
// when they did: zero without a sign-in.
type BrowserAuth func(header) (user string, signedIn time.Time)

// DevAuth trusts the X-Banda-User header and defaults to "dev".
// ponytail: local development only; OIDC replaces it when configured.
func DevAuth(h header) (string, time.Time) { return cmp.Or(h.Get("X-Banda-User"), "dev"), time.Time{} }

// browser is the user of a plain HTTP request, or "".
func (s *Service) browser(r *http.Request) string {
	id, _ := s.Browser(r.Header)
	return id
}

type signedInKey struct{}

var (
	errSignIn = connect.NewError(connect.CodeUnauthenticated, "sign in required")
	// The web goes to /signin for this, which loads the new app and, with the session still there, goes straight back.
	errOldPage = connect.NewError(connect.CodeUnauthenticated, "Banda was updated: reload this page")
	errOldApp  = connect.NewError(connect.CodeFailedPrecondition, "Update the Banda app")
)

// Auth authenticates calls. The phone app's carry its bearer token, which then
// decides alone: whatever cookie comes along is ignored. Browsers' are
// Browser's. RunnerService's carry their own token and pass through.
func (s *Service) Auth(next connect.ServerFunc) connect.ServerFunc {
	return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
		if strings.HasPrefix(spec.Procedure, "/banda.v1.RunnerService/") {
			return next(ctx, spec, stream)
		}
		info, ok := connect.CallInfoForServerContext(ctx)
		if !ok {
			return errSignIn
		}
		current := info.RequestHeader().Get("Banda-Contract") == strconv.Itoa(int(bandav1.Contract_CONTRACT_CURRENT))
		if token, ok := bearer(info.RequestHeader()); ok {
			if !current {
				return errOldApp
			}
			return s.serveApp(ctx, token, next, spec, stream)
		}
		id, signedIn := s.Browser(info.RequestHeader())
		if id == "" {
			return errSignIn
		}
		if !current {
			return errOldPage
		}
		if !signedIn.IsZero() {
			ctx = context.WithValue(ctx, signedInKey{}, signedIn)
		}
		return next(WithUser(ctx, id), spec, stream)
	}
}
