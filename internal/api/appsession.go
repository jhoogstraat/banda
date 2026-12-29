package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
)

// The phone app signs in as an OAuth client of Banda would (docs/mobile.md,
// "Sign-in"): the person confirms on the web page /app, whose AppAuthorize
// makes a one-time code and sends it to the app's redirect. The app trades it,
// with the PKCE verifier only it has, for a bearer token of its own. What
// guards against whom:
//   - a link someone sends: the confirmation, which a browser session gives and
//     an app's can't, and no code goes to an address on the internet;
//   - another app on the phone that gets the code: it lacks the verifier;
//   - replay: a code is gone at its first use, also with a wrong verifier.

const (
	appCodeTTL    = 2 * time.Minute
	appSessionTTL = 30 * 24 * time.Hour // fixed: someone who left the provider loses the app too
	// appSignInAge is how long after the provider's sign-in the browser may let
	// a phone in. An older session would lend it 30 more days, also to someone
	// the provider doesn't know any more.
	appSignInAge = 10 * time.Minute
	// appTokenPrefix tells the app's tokens from runners', which have none (and
	// are looked up elsewhere), and lets secret scanners find one.
	appTokenPrefix = "banda_app_"
	maxDevice      = 40
)

// appCode is a confirmed sign-in waiting for the app's exchange.
type appCode struct {
	user, device, challenge string
	expires                 time.Time
}

// appStream is an open server stream of an app session: end cuts it.
type appStream struct {
	tokenHash string
	end       context.CancelFunc
}

// appSessions is the in-memory side of the app's sign-in.
// ponytail: one API replica; a restart ends the sign-ins under way (2 minutes) and every stream anyway.
type appSessions struct {
	mu      sync.Mutex
	codes   map[string]appCode
	streams map[*appStream]struct{}
}

type appSessionKey struct{}

// appSession is the id of the app session a call was made with, "" for a browser's.
func appSession(ctx context.Context) string {
	id, _ := ctx.Value(appSessionKey{}).(string)
	return id
}

// ParseAppRedirects reads APP_REDIRECTS: comma-separated exp:// or exps://
// addresses the app may sign in at, besides the ones appRedirect allows.
func ParseAppRedirects(s string) ([]string, error) {
	var out []string
	for r := range strings.SplitSeq(s, ",") {
		if r = strings.TrimSpace(r); r == "" {
			continue
		}
		u, err := url.Parse(r)
		if err != nil || u.Scheme != "exp" && u.Scheme != "exps" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
			return nil, fmt.Errorf("%q is not an exp:// or exps:// address", r)
		}
		out = append(out, r)
	}
	return out, nil
}

// appRedirect returns redirect if codes may go there: the app itself, Expo Go
// showing a project of this network (Expo Go opens anybody's, so an address on
// the internet could be an attacker's), or one the API was told about.
func appRedirect(redirect string, configured []string) (*url.URL, bool) {
	u, err := url.Parse(redirect)
	if err != nil {
		return nil, false
	}
	if slices.Contains(configured, redirect) {
		return u, true
	}
	// One way to write each: the phone may read any other differently.
	if u.String() != redirect || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return nil, false
	}
	switch u.Scheme {
	case "banda":
		return u, u.Host == "signin" && u.Path == ""
	case "exp":
		return u, privateHost(u) && u.EscapedPath() == "/--/signin"
	}
	return nil, false
}

// privateHost is whether u's host is localhost or an IP literal of this machine or a
// private network, with a valid port or none. Names could resolve to anywhere.
func privateHost(u *url.URL) bool {
	if port := u.Port(); port != "" {
		if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
			return false
		}
	} else if strings.HasSuffix(u.Host, ":") {
		return false
	}
	if u.Hostname() == "localhost" {
		return true
	}
	ip, err := netip.ParseAddr(u.Hostname())
	return err == nil && ip.Zone() == "" && (ip.IsLoopback() || ip.IsPrivate())
}

func validChallenge(c string) bool {
	b, err := base64.RawURLEncoding.Strict().DecodeString(c)
	return err == nil && len(c) == 43 && len(b) == sha256.Size
}

func verifies(challenge, verifier string) bool {
	sum := sha256.Sum256([]byte(verifier))
	return subtle.ConstantTimeCompare([]byte(challenge), []byte(base64.RawURLEncoding.EncodeToString(sum[:]))) == 1
}

// deviceName is what the app calls the phone, fit for a list: printable and short.
func deviceName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return -1
	}, s)
	return or(firstLine(s, maxDevice), "Phone")
}

func (s *Service) AppAuthorize(ctx context.Context, req *bandav1.AppAuthorizeRequest) (*bandav1.AppAuthorizeResponse, error) {
	if appSession(ctx) != "" {
		return nil, connect.NewError(connect.CodePermissionDenied, "sign in to the app from a browser: a signed-in app can't sign in another")
	}
	// As for uploads: a previewed app is on Banda's site, so its requests carry the viewer's cookie. Its JSON
	// would need a CORS preflight that nothing answers; this doesn't rely on that alone.
	if info, ok := connect.CallInfoForServerContext(ctx); ok {
		if site := info.RequestHeader().Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
			return nil, connect.NewError(connect.CodePermissionDenied, "only Banda's own page signs the app in")
		}
	}
	// The page goes through the sign-in and comes back. Dev auth has none.
	if at, ok := ctx.Value(signedInKey{}).(time.Time); ok && time.Since(at) > appSignInAge {
		return nil, connect.NewError(connect.CodeUnauthenticated, "sign in again to let a phone in")
	}
	if !validChallenge(req.Challenge) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "challenge must be a PKCE S256 challenge: 43 base64url characters")
	}
	u, ok := appRedirect(req.Redirect, s.AppRedirects)
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, "Banda doesn't send sign-ins to that address")
	}
	by := user(ctx)
	if err := s.store.EnsureUser(ctx, by); err != nil {
		return nil, err
	}
	code := s.apps.newCode(appCode{user: by, device: deviceName(req.Device), challenge: req.Challenge, expires: time.Now().Add(appCodeTTL)})
	if u.RawQuery != "" { // a configured address can have one
		u.RawQuery += "&"
	}
	u.RawQuery += "code=" + code
	return &bandav1.AppAuthorizeResponse{Url: u.String()}, nil
}

func (a *appSessions) newCode(c appCode) string {
	code := rand.Text()
	a.mu.Lock()
	defer a.mu.Unlock()
	for k, old := range a.codes {
		if time.Now().After(old.expires) {
			delete(a.codes, k)
		}
	}
	a.codes[code] = c
	return code
}

// takeCode returns the code's sign-in once, unless it expired.
func (a *appSessions) takeCode(code string) (appCode, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	c, ok := a.codes[code]
	delete(a.codes, code)
	return c, ok && time.Now().Before(c.expires)
}

// AppTokenHandler is POST /auth/app/token: the app trades its code, with the
// PKCE verifier, for its token. Without a session or cookie, so nothing for
// another site to ride on.
func (s *Service) AppTokenHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Code     string `json:"code"`
			Verifier string `json:"verifier"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
			http.Error(w, "expected JSON with code and verifier", http.StatusBadRequest)
			return
		}
		c, ok := s.apps.takeCode(req.Code)
		if ok && !verifies(c.challenge, req.Verifier) { // someone else's app may have the code
			slog.Warn("app sign-in with a wrong verifier", "user", c.user)
			ok = false
		}
		if !ok { // one answer, whatever was wrong
			http.Error(w, "this sign-in expired or was used already: sign in again from the app", http.StatusBadRequest)
			return
		}
		token := appTokenPrefix + rand.Text()
		a := store.AppSession{ID: strings.ToLower(rand.Text()), UserID: c.user, TokenHash: store.TokenHash(token), Device: c.device,
			ExpiresAt: time.Now().Add(appSessionTTL).UTC().Truncate(time.Second)}
		if err := s.store.CreateAppSession(r.Context(), a); err != nil {
			slog.Error("create app session", "user", c.user, "err", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		slog.Info("app signed in", "user", c.user, "session", a.ID)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(map[string]any{"token": token, "id": a.ID, "user": a.UserID, "expires": a.ExpiresAt})
	}
}

// bearer returns the app's token from an Authorization: Bearer header, and
// whether there is one. Any other credentials are some proxy's in front of
// Banda, which may send its own along with a browser's cookie.
func bearer(h header) (string, bool) {
	scheme, token, _ := strings.Cut(h.Get("Authorization"), " ")
	token = strings.TrimSpace(token)
	return token, strings.EqualFold(scheme, "Bearer") && strings.HasPrefix(token, appTokenPrefix)
}

// tokenSession is the session of the app's bearer token.
func (s *Service) tokenSession(ctx context.Context, token string) (store.AppSession, error) {
	return s.store.AppSession(ctx, store.TokenHash(token))
}

// AppAuth authenticates calls that carry the app's bearer token, which then
// decides alone: whatever cookie comes along is ignored. Every other call is
// browser's to authenticate, RunnerService's own tokens included. A session's
// server streams end when it does.
func (s *Service) AppAuth(browser connect.ServerInterceptor) connect.ServerInterceptor {
	return func(next connect.ServerFunc) connect.ServerFunc {
		other := browser(next)
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			info, ok := connect.CallInfoForServerContext(ctx)
			if !ok || strings.HasPrefix(spec.Procedure, "/banda.v1.RunnerService/") {
				return other(ctx, spec, stream)
			}
			token, ok := bearer(info.RequestHeader())
			if !ok {
				return other(ctx, spec, stream)
			}
			streaming, client := spec.StreamType != connect.StreamTypeUnary, ctx
			if streaming {
				// Before the session is looked up: one signed out right after that still ends the stream.
				var forget func()
				ctx, forget = s.apps.follow(ctx, store.TokenHash(token))
				defer forget()
			}
			a, err := s.tokenSession(ctx, token)
			if errors.Is(err, store.ErrNoAppSession) {
				return connect.NewError(connect.CodeUnauthenticated, "sign in required")
			} else if err != nil {
				return publicError(ctx, spec.Procedure, err)
			}
			if streaming {
				var cancel context.CancelFunc
				ctx, cancel = context.WithDeadline(ctx, a.ExpiresAt)
				defer cancel()
			}
			err = next(context.WithValue(WithUser(ctx, a.UserID), appSessionKey{}, a.ID), spec, stream)
			if ctx.Err() != nil && client.Err() == nil { // the session ended, not the client
				return connect.NewError(connect.CodeUnauthenticated, "signed out")
			}
			return err
		}
	}
}

// follow returns a context that ends with the session of tokenHash.
func (a *appSessions) follow(ctx context.Context, tokenHash string) (context.Context, func()) {
	ctx, cancel := context.WithCancel(ctx)
	st := &appStream{tokenHash: tokenHash, end: cancel}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.streams[st] = struct{}{}
	return ctx, func() {
		cancel()
		a.mu.Lock()
		defer a.mu.Unlock()
		delete(a.streams, st)
	}
}

func (a *appSessions) endStreams(tokenHash string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for st := range a.streams {
		if st.tokenHash == tokenHash {
			st.end()
		}
	}
}

func (s *Service) ListAppSessions(ctx context.Context, _ *bandav1.ListAppSessionsRequest) (*bandav1.ListAppSessionsResponse, error) {
	sessions, err := s.store.AppSessions(ctx, user(ctx))
	if err != nil {
		return nil, err
	}
	res := &bandav1.ListAppSessionsResponse{}
	for _, a := range sessions {
		res.Sessions = append(res.Sessions, &bandav1.AppSession{Id: a.ID, Device: a.Device,
			Created: timestamppb.New(a.CreatedAt), Expires: timestamppb.New(a.ExpiresAt), Current: a.ID == appSession(ctx)})
	}
	return res, nil
}

func (s *Service) RevokeAppSession(ctx context.Context, req *bandav1.RevokeAppSessionRequest) (*bandav1.RevokeAppSessionResponse, error) {
	hash, err := s.store.DeleteAppSession(ctx, req.Id, user(ctx))
	if err != nil {
		return nil, err
	}
	s.apps.endStreams(hash) // after the delete, see AppAuth
	slog.Info("app signed out", "user", user(ctx), "session", req.Id)
	return &bandav1.RevokeAppSessionResponse{}, nil
}
