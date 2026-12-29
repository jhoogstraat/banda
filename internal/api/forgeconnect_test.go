package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"

	"github.com/jhoogstraat/banda/internal/forge"
	"github.com/jhoogstraat/banda/internal/store"
)

func TestFlowState(t *testing.T) {
	f := &forges{key: signer("k")}
	sign := func(key signer, v string, ttl time.Duration) string { return key.sign(v, time.Now().Add(ttl)) }
	state := f.state(time.Minute, "app", "alice", "github.com", "acme", "42")
	if host, extra, ok := f.checkState(state, "app", "alice", 2); !ok || host != "github.com" || strings.Join(extra, " ") != "acme 42" {
		t.Errorf("valid state: %q %q %v", host, extra, ok)
	}
	for name, c := range map[string]struct{ state, kind, user string }{
		"another user's browser": {state, "app", "mallory"},
		"signed out":             {state, "app", ""},
		"another flow":           {state, "connect", "alice"},
		"tampered":               {"x" + state[1:], "app", "alice"},
		"another API's":          {sign(signer("other"), "app|alice|github.com|nonce|acme|42", time.Minute), "app", "alice"},
		"expired":                {sign(f.key, "app|alice|github.com|nonce|acme|42", -time.Second), "app", "alice"},
		"malformed":              {sign(f.key, "app|alice", time.Minute), "app", "alice"},
	} {
		if _, _, ok := f.checkState(c.state, c.kind, c.user, 2); ok {
			t.Errorf("%s: accepted", name)
		}
	}
	if v := f.verifier(state); len(v) != 43 || v != f.verifier(state) || v == f.verifier(state+"x") {
		t.Errorf("PKCE verifier %q: want 43 characters, the same for a state, another for another", v)
	}
}

// fakeForge is GitLab as far as tokens go. A refresh token (api-r1, git-r1)
// works once and its successor keeps the grant; what is revoked, it notes.
type fakeForge struct {
	app       *forge.App
	refreshes map[string]int // by grant
	revoked   []string
}

func newFakeForge(t *testing.T) *fakeForge {
	t.Helper()
	var mu sync.Mutex
	f := &fakeForge{refreshes: map[string]int{}}
	valid := map[string]string{"api-r1": "api", "git-r1": "git"} // refresh token: grant
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		mu.Lock()
		defer mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		grant := valid[r.Form.Get("refresh_token")]
		switch {
		case r.URL.Path == "/oauth/revoke":
			f.revoked = append(f.revoked, r.Form.Get("token"))
		case r.URL.Path == "/oauth/token/info":
			fmt.Fprint(w, `{"resource_owner_id":7}`)
		case r.URL.Path == "/api/v4/user":
			fmt.Fprint(w, `{"id":7,"username":"alice"}`)
		case r.Form.Get("grant_type") == "authorization_code": // the code is the scope asked for
			fmt.Fprintf(w, `{"access_token":"new-a","refresh_token":"new-r","expires_in":7200,"scope":%q}`, r.Form.Get("code"))
		case grant == "":
			w.WriteHeader(http.StatusBadRequest)
			fmt.Fprint(w, `{"error":"invalid_grant"}`)
		default:
			time.Sleep(20 * time.Millisecond) // concurrent callers pile up meanwhile
			delete(valid, r.Form.Get("refresh_token"))
			f.refreshes[grant]++
			n := f.refreshes[grant] + 1
			valid[fmt.Sprintf("%s-r%d", grant, n)] = grant
			json.NewEncoder(w).Encode(map[string]any{"access_token": fmt.Sprintf("%s-a%d", grant, n), "refresh_token": fmt.Sprintf("%s-r%d", grant, n), "expires_in": 7200})
		}
	}))
	t.Cleanup(srv.Close)
	a, err := forge.Config{TestURL: srv.URL}.App(forge.GitLab, map[string][]byte{"application-id": []byte("c"), "secret": []byte("s")})
	if err != nil {
		t.Fatal(err)
	}
	f.app = a
	return f
}

// secret is a user's Secret in memory; saving to it fails while fail is set.
type secret struct {
	mu   sync.Mutex
	data map[string][]byte
	fail bool
}

func (s *secret) keeper() *tokenKeeper {
	return &tokenKeeper{conns: map[string]*userConn{},
		load: func(context.Context, string, string) (map[string][]byte, error) {
			s.mu.Lock()
			defer s.mu.Unlock()
			return maps.Clone(s.data), nil
		},
		save: func(_ context.Context, _, _ string, data map[string][]byte) error {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.fail {
				return errors.New("kubernetes is down")
			}
			s.data = data
			return nil
		},
		delete: func(context.Context, string, string) error {
			s.mu.Lock()
			defer s.mu.Unlock()
			s.data = nil
			return nil
		}}
}

func (s *secret) String() string {
	return fmt.Sprintf("%s %s %s %s", s.data["access-token"], s.data["refresh-token"], s.data["git-access-token"], s.data["git-refresh-token"])
}

// expiring is a connection whose tokens both have a minute left.
func expiring() *secret {
	soon := time.Now().Add(time.Minute)
	return &secret{data: encodeTokens([]*oauth2.Token{
		{AccessToken: "api-a1", RefreshToken: "api-r1", Expiry: soon}, {AccessToken: "git-a1", RefreshToken: "git-r1", Expiry: soon}})}
}

// Refresh tokens work once: callers racing on an expiring token get one
// refresh between them, saved before anyone uses it. A connection's two
// grants share a Secret and rotate on their own.
func TestTokenRotation(t *testing.T) {
	f, stored, ctx := newFakeForge(t), expiring(), context.Background()
	k := stored.keeper()
	var wg sync.WaitGroup
	got := make([]string, 20)
	for i := range got {
		wg.Go(func() {
			tok, err := k.token(ctx, f.app, "alice", i%2)
			if err != nil {
				t.Error(err)
				return
			}
			got[i] = tok.AccessToken
		})
	}
	wg.Wait()
	if f.refreshes["api"] != 1 || f.refreshes["git"] != 1 {
		t.Errorf("refreshes %v, want one per grant", f.refreshes)
	}
	for i, tok := range got {
		if tok != []string{"api-a2", "git-a2"}[i%2] {
			t.Fatalf("got %v, want api-a2 and git-a2 alternating", got)
		}
	}
	if stored.String() != "api-a2 api-r2 git-a2 git-r2" {
		t.Errorf("saved %s", stored)
	}

	// Saving fails after a refresh: the new pair is kept and saved first next
	// time, without spending the refresh token again.
	if u, host := k.refused("api-a2"); u != "alice" || host != f.app.Host {
		t.Errorf("a refused token is %q's on %q", u, host)
	}
	stored.fail = true
	if _, err := k.token(ctx, f.app, "alice", apiGrant); err == nil {
		t.Fatal("a refresh that couldn't be saved was used")
	}
	stored.fail = false
	if tok, err := k.token(ctx, f.app, "alice", apiGrant); err != nil || tok.AccessToken != "api-a3" || f.refreshes["api"] != 2 || stored.String() != "api-a3 api-r3 git-a2 git-r2" {
		t.Errorf("after the failed save: %+v %v, %v refreshes, saved %s", tok, err, f.refreshes, stored)
	}

	// The refresh token was used elsewhere: that grant is revoked, the other still works.
	k = (&secret{data: encodeTokens([]*oauth2.Token{{AccessToken: "api-a3"}, {AccessToken: "git-a1", RefreshToken: "git-r1", Expiry: time.Now()}})}).keeper()
	if _, err := k.token(ctx, f.app, "alice", gitGrant); !errors.Is(err, forge.ErrRevoked) {
		t.Errorf("spent refresh token: %v", err)
	}
	if tok, err := k.token(ctx, f.app, "alice", apiGrant); err != nil || tok.AccessToken != "api-a3" {
		t.Errorf("the api grant after git's was refused: %+v %v", tok, err)
	}
}

func TestTokenKeeper(t *testing.T) {
	f, ctx := newFakeForge(t), context.Background()
	for name, c := range map[string]struct {
		stored  oauth2.Token
		want    string
		revoked bool
	}{
		"not connected":                      {},
		"never expires":                      {stored: oauth2.Token{AccessToken: "forever"}, want: "forever"},
		"can't be renewed, a minute left":    {stored: oauth2.Token{AccessToken: "last", Expiry: time.Now().Add(time.Minute)}, want: "last"},
		"can't be renewed, and it has ended": {stored: oauth2.Token{AccessToken: "last", Expiry: time.Now().Add(-time.Minute)}, revoked: true},
	} {
		s := &secret{data: encodeTokens([]*oauth2.Token{&c.stored, {}})}
		tok, err := s.keeper().token(ctx, f.app, "bob", apiGrant)
		if errors.Is(err, forge.ErrRevoked) != c.revoked || err == nil && tok.AccessToken != c.want {
			t.Errorf("%s: %+v, %v", name, tok, err)
		}
	}
	if len(f.refreshes) != 0 {
		t.Errorf("refreshes %v", f.refreshes)
	}
}

// A page closed while its call refreshes the token doesn't lose the new pair:
// the refresh token is spent by then, so losing it would end the connection.
func TestRefreshOutlivesCaller(t *testing.T) {
	f, stored := newFakeForge(t), expiring()
	k := stored.keeper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Millisecond) // the fake takes 20 ms
	defer cancel()
	k.token(ctx, f.app, "alice", apiGrant)
	tok, err := k.token(context.Background(), f.app, "alice", apiGrant)
	if err != nil || tok.AccessToken != "api-a2" || f.refreshes["api"] != 1 || stored.String() != "api-a2 api-r2 git-a1 git-r1" {
		t.Errorf("after a caller left mid-refresh: %+v %v, %v refreshes, saved %s", tok, err, f.refreshes, stored)
	}
}

// A refresh in flight when the connection is forgotten (a disconnect, a
// revocation) can't bring its tokens back: forget waits for it, and the
// connection is dead from then on.
func TestForgetDuringRefresh(t *testing.T) {
	f, stored, ctx := newFakeForge(t), expiring(), context.Background()
	k := stored.keeper()
	saving, release, save := make(chan struct{}), make(chan struct{}), k.save
	k.save = func(ctx context.Context, user, host string, data map[string][]byte) error {
		saving <- struct{}{}
		<-release
		return save(ctx, user, host, data)
	}
	refreshed, forgotten := make(chan struct{}), make(chan struct{})
	go func() {
		k.token(ctx, f.app, "alice", apiGrant)
		close(refreshed)
	}()
	<-saving // refreshed, saving the new pair
	go func() {
		k.forget(ctx, "alice", f.app.Host)
		close(forgotten)
	}()
	select {
	case <-forgotten:
		t.Fatal("forget returned while a refresh was still saving: the Secret it deletes comes back")
	case <-time.After(50 * time.Millisecond):
	}
	close(release)
	<-forgotten
	<-refreshed
	if stored.data != nil {
		t.Errorf("the forgotten connection's tokens were saved again: %s", stored)
	}
	if tok, err := k.token(ctx, f.app, "alice", apiGrant); err != nil || tok.AccessToken != "" {
		t.Errorf("after forget: %+v, %v; want not connected", tok, err)
	}
}

// forgeService is a Service with app on host (nil: none) and alice's Secret,
// so nothing reaches Kubernetes.
func forgeService(app *forge.App, host string, stored *secret) *Service {
	s := &Service{forges: newForges(nil), PublicURL: "https://banda", tokens: forgeTokens{m: map[string]cachedToken{}}}
	s.forges.tokens = stored.keeper()
	*s.forges.slot(forge.GitLab, host) = appSlot{app: app, at: time.Now()}
	s.forges.slot(forge.GitHub, "").at = time.Now() // no GitHub App
	return s
}

// The flow keeps the first grant until the second, found only by the nonce in
// that one's state. A flow abandoned for 10 minutes is swept by the next one,
// and its grant revoked on GitLab.
func TestPendingGrants(t *testing.T) {
	f, ctx := newFakeForge(t), context.Background()
	s := forgeService(f.app, "gitlab.com", &secret{})
	s.forges.pending["old"] = pendingGrants{f.app, []*oauth2.Token{{RefreshToken: "abandoned"}}, time.Now().Add(-11 * time.Minute)}
	s.forges.pending["recent"] = pendingGrants{f.app, []*oauth2.Token{{RefreshToken: "waiting"}}, time.Now()}
	next, err := s.connect(ctx, "alice", "gitlab.com", "https://banda/cb", 0, pendingGrants{}, "api", "state", "/t/x")
	u, _ := url.Parse(next)
	if err != nil || u.Query().Get("scope") != "write_repository" {
		t.Fatal(next, err)
	}
	if !slices.Equal(f.revoked, []string{"abandoned"}) || len(s.forges.pending) != 2 {
		t.Errorf("revoked %v, pending %v", f.revoked, s.forges.pending)
	}
	_, extra, ok := s.forges.checkState(u.Query().Get("state"), "connect", "alice", 3)
	if !ok || extra[0] != "1" || extra[2] != "/t/x" {
		t.Fatalf("the second grant's state holds %v", extra)
	}
	if p := s.forges.takePending(extra[1]); len(p.grants) != 1 || p.grants[0].RefreshToken != "new-r" {
		t.Errorf("the flow's own pending grant: %+v", p)
	}
	if p := s.forges.takePending(extra[1]); p.app != nil {
		t.Error("a nonce worked twice")
	}
}

// Both grants or neither: when they can't be saved, that is an error (not
// "Connected"), and both are revoked on GitLab.
func TestKeepsAllGrantsOrNone(t *testing.T) {
	f := newFakeForge(t)
	s := forgeService(f.app, "gitlab.com", &secret{fail: true})
	db, err := pgxpool.New(context.Background(), "postgres://127.0.0.1:1/down")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s.store = store.New(db)
	first := pendingGrants{f.app, []*oauth2.Token{{AccessToken: "api-a", RefreshToken: "api-r"}}, time.Now()}
	if _, err := s.connect(context.Background(), "alice", "gitlab.com", "https://banda/cb", 1, first, "write_repository", "state", ""); err == nil {
		t.Error("the grants couldn't be saved, and nobody heard")
	}
	if !slices.Equal(f.revoked, []string{"api-r", "new-r"}) {
		t.Errorf("revoked %v", f.revoked)
	}
}

// git gets the git grant's token, never the api grant's, as oauth2 with its expiry.
func TestGitLabCredential(t *testing.T) {
	f, ctx := newFakeForge(t), context.Background()
	later := time.Now().Add(2 * time.Hour).UTC().Truncate(time.Second)
	th := store.Thread{ID: "t", OwnerID: "alice", RepoURL: "https://gitlab.com/g/sub/p.git"}
	s := forgeService(f.app, "gitlab.com", &secret{data: encodeTokens([]*oauth2.Token{{AccessToken: "api-x", Expiry: later}, {AccessToken: "git-x", Expiry: later}})})
	if res, err := s.gitLabCredential(ctx, f.app, th); err != nil || res.Username != "oauth2" || res.Password != "git-x" || !res.ExpiresAt.AsTime().Equal(later) {
		t.Errorf("got %v, %v", res, err)
	}
	// No application on the host: a reason to act on.
	_, err := forgeService(nil, "gitlab.com", &secret{}).gitCredential(ctx, th)
	var ce *connect.Error
	if !errors.As(err, &ce) || ce.Code() != connect.CodeFailedPrecondition || !strings.HasPrefix(ce.Message(), "set up GitLab for gitlab.com in Settings") {
		t.Errorf("no application: %v", err)
	}
}

// forgeToken is the api grant's token once connected, never git's; otherwise
// the legacy secret, as before.
func TestForgeToken(t *testing.T) {
	f := newFakeForge(t)
	connected := &secret{data: encodeTokens([]*oauth2.Token{{AccessToken: "api-x"}, {AccessToken: "git-x"}})}
	for name, c := range map[string]struct {
		s          *Service
		token, fix string
	}{
		"connected":      {forgeService(f.app, "gitlab.com", connected), "api-x", "reconnect GitLab in Settings"},
		"not connected":  {forgeService(f.app, "gitlab.com", &secret{}), "glpat-legacy", "check GITLAB_TOKEN in Settings"},
		"no application": {forgeService(nil, "gitlab.com", &secret{}), "glpat-legacy", "check GITLAB_TOKEN in Settings"},
	} {
		c.s.tokens.m["alice "+forge.GitLab] = cachedToken{value: "glpat-legacy", name: "GITLAB_TOKEN", at: time.Now()}
		if tok, err := c.s.forgeToken(context.Background(), "alice", forge.GitLab, "gitlab.com"); err != nil || tok.Value != c.token || tok.Fix != c.fix {
			t.Errorf("%s: %+v %v", name, tok, err)
		}
	}
}

// A connect flow returns only to a thread's page: anything else is an open redirect.
func TestBackTo(t *testing.T) {
	for back, want := range map[string]string{
		"/t/0b7c6d2e-9a1f-4c3b-8e5d-1f2a3b4c5d6e": "/t/0b7c6d2e-9a1f-4c3b-8e5d-1f2a3b4c5d6e",
		"": "", "/settings": "", "//evil.example/t/x": "", "https://evil.example/t/x": "", "/t/x/../../evil": "",
		"/t/x?y=1": "", "/t/x#y": "", "/t/x\\evil": "", "/t/x|y": "", "/t/x\n": "",
	} {
		r := httptest.NewRequest("GET", "/github/connect?"+url.Values{"back": {back}}.Encode(), nil)
		if got := backTo(r); got != want {
			t.Errorf("backTo(%q) = %q, want %q", back, got, want)
		}
	}
}
