package api

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect/v2"
	"golang.org/x/oauth2"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/forge"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
)

// Users' connections to the team's apps ("Connect GitHub"). A user's tokens
// are in the Secret banda-forge-<hash>, which no pod mounts; Postgres keeps
// who is connected as whom, and nothing here logs or returns a token.
// Sandboxes get one that is only good for git, through GitCredential.

// tokenKeeper keeps users' app tokens fresh. Refresh tokens work once, so
// refreshes are serialized per connection and the new pair is saved before
// the new access token is used: losing it would disconnect them.
// ponytail: locks in one API; several replicas would need a lock in Kubernetes or Postgres.
type tokenKeeper struct {
	load   func(ctx context.Context, user, host string) (map[string][]byte, error)
	save   func(ctx context.Context, user, host string, data map[string][]byte) error
	delete func(ctx context.Context, user, host string) error

	mu    sync.Mutex
	conns map[string]*userConn // user, host
}

// userConn is a user's connection to a host: a token per grant (forge.App.Grants).
type userConn struct {
	mu     sync.Mutex
	grants []*oauth2.Token
	loaded bool
	// unsaved: refreshed but not yet saved; saved before anything else.
	unsaved bool
	// dead: forgotten (disconnected, revoked, the app replaced); a caller
	// that got it before must not save its tokens again.
	dead bool
}

func newTokenKeeper(sb *sandbox.Client) *tokenKeeper {
	return &tokenKeeper{conns: map[string]*userConn{},
		load: func(ctx context.Context, user, host string) (map[string][]byte, error) {
			return sb.Secret(ctx, sandbox.ForgeSecret(user, host))
		},
		save: func(ctx context.Context, user, host string, data map[string][]byte) error {
			return sb.PutSecret(ctx, sandbox.ForgeSecret(user, host), "forge-connection", data)
		},
		delete: func(ctx context.Context, user, host string) error {
			return sb.DeleteSecret(ctx, sandbox.ForgeSecret(user, host))
		}}
}

// refreshBefore is how long before expiry a token is refreshed.
const refreshBefore = 5 * time.Minute

// lock returns the user's connection to a's host, locked and with its tokens loaded.
func (k *tokenKeeper) lock(ctx context.Context, a *forge.App, user string) (*userConn, error) {
	k.mu.Lock()
	c := k.conns[user+" "+a.Host]
	if c == nil {
		c = &userConn{}
		k.conns[user+" "+a.Host] = c
	}
	k.mu.Unlock()
	c.mu.Lock()
	if c.loaded || c.dead {
		return c, nil
	}
	data, err := k.load(ctx, user, a.Host)
	if err != nil {
		c.mu.Unlock()
		return nil, err
	}
	c.grants, c.loaded = decodeTokens(data, a.Grants()), true
	return c, nil
}

// token is the user's token of one of the app's grants, refreshed when it is
// about to expire; an empty one if they haven't connected.
func (k *tokenKeeper) token(ctx context.Context, a *forge.App, user string, grant int) (*oauth2.Token, error) {
	ctx, cancel := finish(ctx)
	defer cancel()
	c, err := k.lock(ctx, a, user)
	if err != nil {
		return nil, err
	}
	defer c.mu.Unlock()
	if c.dead {
		return &oauth2.Token{}, nil
	}
	save := func() error {
		err := k.save(ctx, user, a.Host, encodeTokens(c.grants))
		c.unsaved = err != nil
		return err
	}
	if c.unsaved {
		if err := save(); err != nil {
			return nil, err
		}
	}
	t := c.grants[grant]
	if t.AccessToken == "" || t.Expiry.IsZero() || time.Until(t.Expiry) > refreshBefore {
		return t, nil
	}
	if t.RefreshToken == "" && time.Until(t.Expiry) > 0 { // can't be renewed: good until it expires
		return t, nil
	}
	fresh, err := a.Refresh(ctx, t.RefreshToken)
	if errors.Is(err, forge.ErrRevoked) {
		c.grants[grant] = &oauth2.Token{} // its access token is no use either
	}
	if err != nil {
		return nil, err
	}
	c.grants[grant] = fresh // kept even if saving fails: the old refresh token is spent
	return fresh, save()
}

// finish is ctx for work that must not stop halfway because the browser went
// away: spending a code or a refresh token, which work once, and saving what
// came back. It ends after a minute.
func finish(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
}

// stored are the tokens of the user's connection as they are, refreshed or not.
func (k *tokenKeeper) stored(ctx context.Context, a *forge.App, user string) ([]*oauth2.Token, error) {
	c, err := k.lock(ctx, a, user)
	if err != nil {
		return nil, err
	}
	defer c.mu.Unlock()
	return append([]*oauth2.Token(nil), c.grants...), nil
}

// put keeps a new connection's tokens, all of them in one write.
func (k *tokenKeeper) put(ctx context.Context, a *forge.App, user string, grants []*oauth2.Token) error {
	c, err := k.lock(ctx, a, user)
	if err != nil {
		return err
	}
	defer c.mu.Unlock()
	if c.dead {
		return errors.New("the connection ended meanwhile")
	}
	if err := k.save(ctx, user, a.Host, encodeTokens(grants)); err != nil {
		return err
	}
	c.grants, c.unsaved = grants, false
	return nil
}

// forget deletes the user's tokens. A refresh in flight finishes first (and
// saves), so they are gone for good.
func (k *tokenKeeper) forget(ctx context.Context, user, host string) error {
	k.mu.Lock()
	c := k.conns[user+" "+host]
	delete(k.conns, user+" "+host)
	k.mu.Unlock()
	if c != nil {
		c.mu.Lock()
		c.dead, c.grants = true, nil
		c.mu.Unlock()
	}
	return k.delete(ctx, user, host)
}

// refused makes the next use of an access token the forge refused refresh it,
// whatever its expiry says here. It says whose it is, if it is anyone's.
func (k *tokenKeeper) refused(token string) (user, host string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	for key, c := range k.conns {
		if !c.mu.TryLock() { // being refreshed: it gets a new token anyway
			continue
		}
		for i, t := range c.grants {
			if token != "" && subtle.ConstantTimeCompare([]byte(t.AccessToken), []byte(token)) == 1 {
				c.grants[i] = &oauth2.Token{AccessToken: token, RefreshToken: t.RefreshToken, Expiry: time.Now()}
				user, host, _ = strings.Cut(key, " ")
			}
		}
		c.mu.Unlock()
	}
	return user, host
}

// grantKeys prefix each grant's keys in the user's Secret: the API's, git's.
var grantKeys = []string{"", "git-"}

func encodeTokens(grants []*oauth2.Token) map[string][]byte {
	data := map[string][]byte{}
	for i, t := range grants {
		expires := ""
		if !t.Expiry.IsZero() {
			expires = t.Expiry.UTC().Format(time.RFC3339)
		}
		data[grantKeys[i]+"access-token"] = []byte(t.AccessToken)
		data[grantKeys[i]+"refresh-token"] = []byte(t.RefreshToken)
		data[grantKeys[i]+"expires-at"] = []byte(expires)
	}
	return data
}

func decodeTokens(data map[string][]byte, n int) []*oauth2.Token {
	var grants []*oauth2.Token
	for _, prefix := range grantKeys[:n] {
		expires, _ := time.Parse(time.RFC3339, string(data[prefix+"expires-at"]))
		grants = append(grants, &oauth2.Token{AccessToken: string(data[prefix+"access-token"]), RefreshToken: string(data[prefix+"refresh-token"]), Expiry: expires})
	}
	return grants
}

// The grants of a connection, in the order users give them.
const (
	apiGrant = iota
	gitGrant // GitLab's
)

// userToken is the user's token of a grant, empty if they haven't connected.
// A grant the forge refuses for good breaks the connection.
func (s *Service) userToken(ctx context.Context, a *forge.App, userID string, grant int) (*oauth2.Token, error) {
	t, err := s.forges.tokens.token(ctx, a, userID, grant)
	if errors.Is(err, forge.ErrRevoked) {
		s.breakConnection(ctx, a, userID)
	}
	return t, err
}

var errNotConnected = errors.New("not connected")

// asUser calls do with the user's token of a grant. One the forge refuses is
// renewed, and do called once more.
func (s *Service) asUser(ctx context.Context, a *forge.App, userID string, grant int, do func(t *oauth2.Token) error) error {
	for again := false; ; again = true {
		t, err := s.userToken(ctx, a, userID, grant)
		if err != nil {
			return err
		}
		if t.AccessToken == "" {
			return errNotConnected
		}
		if err = do(t); forge.Status(err) != http.StatusUnauthorized || again {
			return err
		}
		s.forges.tokens.refused(t.AccessToken)
	}
}

// TokenRefused hears of a token a forge answered 401 to (forge.Config.Refused):
// if it is a connection's, it expired or the user revoked it. Only the refresh
// token can tell: userToken breaks the connection if the forge refuses that
// too, and otherwise the next call uses the new pair.
func (s *Service) TokenRefused(token string) {
	userID, host := s.forges.tokens.refused(token)
	if userID == "" {
		return
	}
	slog.Info("a forge refused a user's token", "host", host, "user", userID)
	ctx := context.Background()
	if a := s.appFor(ctx, host); a != nil {
		if _, err := s.userToken(ctx, a, userID, apiGrant); err != nil {
			slog.Info("refresh a refused token", "host", host, "user", userID, "err", err)
		}
	}
}

// revoke ends the user's grants on the forge. GitHub's go by the access
// token, which has to be a live one; GitLab's by the refresh token.
func (s *Service) revoke(ctx context.Context, a *forge.App, userID string) error {
	grants, err := s.forges.tokens.stored(ctx, a, userID)
	if err == nil && a.Kind == forge.GitHub && len(grants) > 0 {
		grants[0], err = s.forges.tokens.token(ctx, a, userID, apiGrant)
		if errors.Is(err, forge.ErrRevoked) { // nothing left to revoke
			return nil
		}
	}
	if err != nil {
		return err
	}
	return revokeAll(ctx, a, grants)
}

func revokeAll(ctx context.Context, a *forge.App, grants []*oauth2.Token) error {
	var errs []error
	for _, t := range grants {
		if t.AccessToken+t.RefreshToken != "" {
			errs = append(errs, a.Revoke(ctx, t))
		}
	}
	return errors.Join(errs...)
}

// breakConnection marks the user's connection broken, revokes what is left of
// it and drops its tokens.
func (s *Service) breakConnection(ctx context.Context, a *forge.App, userID string) {
	ctx, cancel := finish(ctx)
	defer cancel()
	if a.Kind == forge.GitLab { // GitHub's one grant is what was refused
		s.revoke(ctx, a, userID) // best effort: the user may have revoked the application already
	}
	if err := s.forges.tokens.forget(ctx, userID, a.Host); err != nil {
		slog.Error("delete refused forge tokens", "user", userID, "err", err)
	}
	if err := s.store.BreakForgeConnection(ctx, userID, a.Host); err != nil {
		slog.Error("break forge connection", "user", userID, "err", err)
	}
}

// forgetConnection forgets the user's connection to host: its tokens, then its row.
func (s *Service) forgetConnection(ctx context.Context, userID, host string) error {
	if err := s.forges.tokens.forget(ctx, userID, host); err != nil {
		return err
	}
	return s.store.DeleteForgeConnection(ctx, userID, host)
}

// endConnections revokes (best effort: the app may be gone) and forgets every
// user's connection to a: their tokens are the app's.
func (s *Service) endConnections(ctx context.Context, a *forge.App) error {
	users, err := s.store.ForgeConnectionUsers(ctx, a.Host)
	if err != nil {
		return err
	}
	errs := make([]error, len(users))
	var wg sync.WaitGroup
	for i, u := range users {
		wg.Go(func() {
			if err := s.revoke(ctx, a, u); err != nil {
				slog.Warn("revoke a connection to the old app", "host", a.Host, "user", u, "err", err)
			}
			errs[i] = s.forgetConnection(ctx, u, a.Host)
		})
	}
	wg.Wait()
	return errors.Join(errs...)
}

// disconnect revokes the caller's grants on the forge, then forgets them.
func (s *Service) disconnect(ctx context.Context, a *forge.App, host string) error {
	if a != nil {
		if err := s.revoke(ctx, a, user(ctx)); err != nil {
			return forgeError(err)
		}
	}
	return s.forgetConnection(ctx, user(ctx), host)
}

func (s *Service) DisconnectGitHub(ctx context.Context, _ *emptypb.Empty) (*emptypb.Empty, error) {
	a, err := s.app(ctx, forge.GitHub, "")
	if a == nil {
		return &emptypb.Empty{}, err
	}
	return &emptypb.Empty{}, s.disconnect(ctx, a, a.Host)
}

func (s *Service) DisconnectGitLab(ctx context.Context, req *bandav1.DisconnectGitLabRequest) (*emptypb.Empty, error) {
	host, err := knownHost(forge.GitLab, req.Host)
	if err != nil {
		return nil, err
	}
	return &emptypb.Empty{}, s.disconnect(ctx, s.appFor(ctx, host), host)
}

func refuse(msg string) error { return connect.NewError(connect.CodeFailedPrecondition, msg) }

// noGitToken is the reason without an app: what the runner said before it.
const noGitToken = "an https remote needs a GIT_TOKEN secret"

// GitCredential gives the thread's runner a token for git, for the thread's
// repository as Postgres has it, never one the pod names. Refusals say what
// to do, as a clause the runner ends its push detail with. Only a connected
// runner gets one, as with IdTokens: a runner token taken from a pod is no use
// once the pod is gone (the runner connects before it clones and pushes only
// while connected). Every credential handed out is redacted from what the
// runner sends while it is valid (redact.go).
func (s *Service) GitCredential(ctx context.Context, req *bandav1.RunnerAuth) (*bandav1.GitCredentialResponse, error) {
	t, err := s.runnerThread(ctx, req.ThreadId, req.Token)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	_, up := s.runners[t.ID]
	s.mu.Unlock()
	if !up {
		return nil, errNotRunning
	}
	res, err := s.gitCredential(ctx, t)
	if err != nil {
		return nil, err
	}
	var expires time.Time
	if res.ExpiresAt != nil {
		expires = res.ExpiresAt.AsTime()
	}
	s.handedOut.remember(t.ID, res.Password, expires)
	return res, nil
}

func (s *Service) gitCredential(ctx context.Context, t store.Thread) (*bandav1.GitCredentialResponse, error) {
	repo, ok := Forges.Repo(t.RepoURL)
	if !ok {
		return nil, refuse(noGitToken)
	}
	a := s.appFor(ctx, repo.Host)
	if a == nil && repo.Kind == forge.GitHub {
		return nil, refuse(noGitToken)
	}
	if a == nil {
		if _, err := s.app(ctx, repo.Kind, repo.Host); err != nil {
			return nil, refuse(fmt.Sprintf("the team's GitLab application for %s needs attention: see GitLab in Settings", repo.Host))
		}
		return nil, refuse(fmt.Sprintf("set up GitLab for %s in Settings, so Banda can push as you (or add a GIT_TOKEN secret)", repo.Host))
	}
	conn, err := s.store.ForgeConnection(ctx, t.OwnerID, a.Host)
	if err != nil {
		return nil, err
	}
	var res *bandav1.GitCredentialResponse
	switch {
	case conn == nil:
		err = errNotConnected
	case a.Kind == forge.GitHub:
		res, err = s.gitHubCredential(ctx, a, t, conn.ForgeID, repo.Path)
	default:
		res, err = s.gitLabCredential(ctx, a, t)
	}
	name := forge.Name(a.Kind)
	if errors.Is(err, forge.ErrRevoked) || errors.Is(err, errNotConnected) && conn != nil {
		return nil, refuse("reconnect " + name + " in Settings: " + name + " no longer accepts your connection")
	}
	if errors.Is(err, errNotConnected) {
		return nil, refuse("connect " + name + " in Settings, so Banda can push as you")
	}
	return res, forgeError(err)
}

// gitHubCredential is an installation token for the thread's repository:
// write access if the owner may push there, else read.
func (s *Service) gitHubCredential(ctx context.Context, a *forge.App, t store.Thread, forgeID int64, path string) (*bandav1.GitCredentialResponse, error) {
	owner, name, _ := strings.Cut(path, "/")
	var access string
	err := s.asUser(ctx, a, t.OwnerID, apiGrant, func(tok *oauth2.Token) (err error) {
		access, err = a.Access(ctx, forgeID, tok.AccessToken, owner, name)
		return err
	})
	if err != nil {
		return nil, err
	}
	id, err := a.Installation(ctx, owner, name)
	if err == nil && access == "" {
		return nil, refuse(fmt.Sprintf("your GitHub account can't read %s: ask for access to it on GitHub", path))
	}
	var rt forge.RepoToken
	if err == nil {
		rt, err = a.RepoToken(ctx, t.ID, id, name, access == "write")
	}
	if errors.Is(err, forge.ErrNotInstalled) {
		return nil, refuse(fmt.Sprintf("the team's GitHub App isn't installed for %s: install it at %s", path, a.InstallURL()))
	}
	return &bandav1.GitCredentialResponse{Username: "x-access-token", Password: rt.Token, ExpiresAt: timestamppb.New(rt.Expires)}, err
}

// gitLabCredential is the owner's git-only token for the thread's GitLab
// host. GitLab can't narrow it to the one project: it reaches every project
// the owner can push to, over git, for at most two hours.
func (s *Service) gitLabCredential(ctx context.Context, a *forge.App, t store.Thread) (*bandav1.GitCredentialResponse, error) {
	res := &bandav1.GitCredentialResponse{Username: "oauth2"}
	return res, s.asUser(ctx, a, t.OwnerID, gitGrant, func(tok *oauth2.Token) error {
		res.Password, res.ExpiresAt = tok.AccessToken, nil
		if !tok.Expiry.IsZero() {
			res.ExpiresAt = timestamppb.New(tok.Expiry)
		}
		// Nothing else tells Banda a git token stopped working, and git only says "Access denied".
		if _, err := a.TokenOwner(ctx, tok.AccessToken); forge.Status(err) == http.StatusUnauthorized {
			return err
		}
		return nil
	})
}

// pendingGrants are the grants a user gave so far in a flow that needs more,
// in memory only, under a nonce the next grant's state carries: an abandoned
// flow leaves nothing stored, and its grants are revoked when it is swept.
type pendingGrants struct {
	app    *forge.App
	grants []*oauth2.Token
	at     time.Time
}

// ForgeHandler serves the browser's side of connecting and of creating a
// GitHub App, returning to Settings with ?github=<outcome>, ?gitlab=<outcome>
// or ?github-app=<outcome>:
//   - /<kind>/connect?host= starts connecting the user: to the forge for the
//     app's first grant, with a state bound to them and PKCE from it; only
//     from Banda's own pages (crossSite), so another site can't make a
//     signed-in teammate reconnect;
//   - /<kind>/callback takes a grant's code and goes on to the forge for the
//     next one; with all of them the user is connected, and back on the thread
//     the flow started from (?back=, see backTo) if any;
//   - /github/app is where GitHub returns after creating the app;
//   - /github/installed after installing it.
func (s *Service) ForgeHandler(httpUser func(*http.Request) string) http.Handler {
	mux := http.NewServeMux()
	settings := func(w http.ResponseWriter, r *http.Request, param, outcome string, more ...string) {
		q := url.Values{param: {outcome}}
		if len(more) > 0 {
			q.Set("login", more[0])
		}
		http.Redirect(w, r, "/settings?"+q.Encode()+"#"+param, http.StatusFound)
	}
	for _, kind := range []string{forge.GitHub, forge.GitLab} {
		redirect := s.PublicURL + "/" + kind + "/callback"
		mux.HandleFunc("GET /"+kind+"/connect", func(w http.ResponseWriter, r *http.Request) {
			u := httpUser(r)
			if u == "" {
				http.Redirect(w, r, "/signin?next=/settings%23"+kind, http.StatusFound)
				return
			}
			if crossSite(r) {
				settings(w, r, kind, "cross-site")
				return
			}
			host, err := knownHost(kind, r.URL.Query().Get("host"))
			var a *forge.App
			if err == nil {
				a, _ = s.app(r.Context(), kind, host)
			}
			if a == nil {
				settings(w, r, kind, "no-app")
				return
			}
			http.Redirect(w, r, s.forges.authorize(a, redirect, u, 0, "", backTo(r)), http.StatusFound)
		})
		mux.HandleFunc("GET /"+kind+"/callback", func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := finish(r.Context())
			defer cancel()
			q, u := r.URL.Query(), httpUser(r)
			host, extra, ok := s.forges.checkState(q.Get("state"), "connect", u, 3)
			if !ok || Forges.Known()[host] != kind {
				settings(w, r, kind, "state")
				return
			}
			nonce, back := extra[1], extra[2]
			grant, _ := strconv.Atoi(extra[0]) // signed by this API
			before := s.forges.takePending(nonce)
			if q.Get("error") != "" { // access_denied: they cancelled
				s.abandon(ctx, before)
				settings(w, r, kind, "denied")
				return
			}
			next, err := s.connect(ctx, u, host, redirect, grant, before, q.Get("code"), q.Get("state"), back)
			var other *otherAccount
			switch {
			case errors.As(err, &other):
				settings(w, r, kind, "account", other.login)
			case err != nil:
				slog.Error("connect "+kind, "user", u, "err", err)
				settings(w, r, kind, "failed")
			case next+back != "":
				http.Redirect(w, r, cmp.Or(next, back), http.StatusFound)
			default:
				settings(w, r, kind, "connected")
			}
		})
	}
	// GitHub adds ?installation_id&setup_action to the app's setup URL: Settings
	// only needs to know to ask afresh where it is installed.
	mux.HandleFunc("GET /github/installed", func(w http.ResponseWriter, r *http.Request) { settings(w, r, "github-app", "installed") })
	mux.HandleFunc("GET /github/app", func(w http.ResponseWriter, r *http.Request) {
		u := httpUser(r)
		host, extra, ok := s.forges.checkState(r.URL.Query().Get("state"), "app", u, 2)
		if !ok {
			settings(w, r, "github-app", "state")
			return
		}
		ctx, cancel := finish(WithUser(r.Context(), u))
		defer cancel()
		outcome, err := s.createApp(ctx, host, extra[0], extra[1], r.URL.Query().Get("code"))
		if err != nil {
			slog.Error("create github app", "user", u, "err", err)
		}
		settings(w, r, "github-app", outcome)
	})
	return mux
}

// crossSite: the browser says another site sent this request (a link or a
// form there). Banda's own pages are same-origin; typing the URL or an old
// browser sends none or no header, which is fine.
func crossSite(r *http.Request) bool {
	site := r.Header.Get("Sec-Fetch-Site")
	return site == "cross-site" || site == "same-site"
}

// threadPage is a thread's page in the web app.
var threadPage = regexp.MustCompile(`^/t/[A-Za-z0-9-]{1,64}$`)

// backTo is where a connect flow returns once connected: the thread page it
// started from (?back=), or "" for Settings. Only a thread's page, so the
// flow redirects nowhere else; failures go to Settings, which explains them.
func backTo(r *http.Request) string {
	if b := r.URL.Query().Get("back"); threadPage.MatchString(b) {
		return b
	}
	return ""
}

// state signs a flow's state: what kind, who started it, on which host, a
// nonce, and what the flow adds.
func (f *forges) state(ttl time.Duration, kind, user, host string, extra ...string) string {
	return f.key.sign(strings.Join(append([]string{kind, user, host, rand.Text()}, extra...), "|"), time.Now().Add(ttl))
}

// checkState verifies a flow's state: signed by this API, unexpired, of that
// kind, and started by the user now in the browser. It returns what the flow
// added, n values.
func (f *forges) checkState(state, kind, httpUser string, n int) (host string, extra []string, ok bool) {
	v, ok := f.key.verify(state, time.Now())
	parts := strings.Split(v, "|")
	if !ok || len(parts) != 4+n || parts[0] != kind || httpUser == "" || subtle.ConstantTimeCompare([]byte(parts[1]), []byte(httpUser)) != 1 {
		return "", nil, false
	}
	return parts[2], parts[4:], true
}

// verifier is the PKCE verifier of a state: derived, so it needs no cookie,
// and never leaves the API (only its challenge does).
func (f *forges) verifier(state string) string {
	return base64.RawURLEncoding.EncodeToString(f.key.mac("pkce " + state))
}

// authorize is where the user gives the app a grant; nonce finds those they
// gave before it.
func (f *forges) authorize(a *forge.App, redirect, user string, grant int, nonce, back string) string {
	state := f.state(10*time.Minute, "connect", user, a.Host, strconv.Itoa(grant), nonce, back)
	return a.AuthorizeURL(redirect, grant, state, f.verifier(state))
}

// takePending removes and returns the grants waiting under nonce.
func (f *forges) takePending(nonce string) pendingGrants {
	f.mu.Lock()
	defer f.mu.Unlock()
	p := f.pending[nonce]
	delete(f.pending, nonce)
	return p
}

// abandon revokes the grants of a flow that won't finish. GitHub's one grant
// isn't: that would end an earlier connection too.
func (s *Service) abandon(ctx context.Context, p pendingGrants) {
	if p.app == nil || p.app.Kind == forge.GitHub {
		return
	}
	if err := revokeAll(ctx, p.app, p.grants); err != nil {
		slog.Info("revoke abandoned grants", "host", p.app.Host, "err", err)
	}
}

// otherAccount: a later grant came from another account than the first (the
// browser's session on the forge changed between the two).
type otherAccount struct{ login string }

func (e *otherAccount) Error() string {
	return "the grants came from different accounts; the first was @" + e.login
}

// connect takes the code of a grant that follows those in before. It returns
// where the user gives the next one, or "" when that was the last: then all
// are saved, tokens first, then the row that says the connection exists. All
// grants or none: whatever fails, those given are revoked.
func (s *Service) connect(ctx context.Context, userID, host, redirect string, grant int, before pendingGrants, code, state, back string) (next string, err error) {
	flow := before
	defer func() {
		if err != nil {
			s.abandon(ctx, flow)
		}
	}()
	a, _ := s.app(ctx, Forges.Known()[host], host)
	if a == nil || a.Host != host || len(before.grants) != grant || grant > 0 && !before.app.Is(a) {
		return "", errors.New("the app changed during the flow, or the API restarted")
	}
	t, err := a.Exchange(ctx, redirect, grant, code, s.forges.verifier(state))
	if err != nil {
		return "", err
	}
	flow = pendingGrants{a, append(before.grants, t), time.Now()}
	if len(flow.grants) < a.Grants() {
		nonce := rand.Text()
		s.wait(ctx, nonce, flow)
		return s.forges.authorize(a, redirect, userID, grant+1, nonce, back), nil
	}
	account, err := a.Account(ctx, flow.grants[apiGrant].AccessToken)
	if err != nil {
		return "", err
	}
	for _, t := range flow.grants[1:] {
		owner, err := a.TokenOwner(ctx, t.AccessToken)
		if err != nil {
			return "", err
		}
		if owner != account.ID {
			return "", &otherAccount{account.Login}
		}
	}
	if a.Kind == forge.GitLab { // GitHub's revocation would end the new grant too
		if err := s.revoke(ctx, a, userID); err != nil {
			slog.Info("revoke replaced grants", "host", host, "user", userID, "err", err)
		}
	}
	err = s.forges.tokens.put(ctx, a, userID, flow.grants)
	if err == nil {
		err = s.store.PutForgeConnection(ctx, store.ForgeConnection{UserID: userID, Host: host, Forge: a.Kind, Login: account.Login,
			ForgeID: account.ID, AvatarURL: account.AvatarURL})
	}
	if err != nil {
		s.forgetConnection(ctx, userID, host)
	}
	return "", err
}

// wait keeps a flow's grants until its next one.
func (s *Service) wait(ctx context.Context, nonce string, flow pendingGrants) {
	s.forges.mu.Lock()
	var stale []pendingGrants
	for k, p := range s.forges.pending { // ponytail: swept on use; a team starts few flows
		if time.Since(p.at) > 10*time.Minute {
			stale = append(stale, p)
			delete(s.forges.pending, k)
		}
	}
	s.forges.pending[nonce] = flow
	s.forges.mu.Unlock()
	for _, p := range stale { // their grants end on the forge too
		s.abandon(ctx, p)
	}
}
