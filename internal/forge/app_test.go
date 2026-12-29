package forge

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"golang.org/x/oauth2"
)

var testKey, _ = rsa.GenerateKey(rand.Reader, 2048)

// secrets is what each kind's Secret holds.
var secrets = map[string]map[string][]byte{
	GitHub: {"app-id": []byte("42"), "slug": []byte("banda"), "client-id": []byte("Iv1.abc"), "client-secret": []byte("shh"),
		"private-key": pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(testKey)})},
	GitLab: {"application-id": []byte("Iv1.abc"), "secret": []byte("shh")},
}

func testApp(t *testing.T, kind, base string) *App {
	t.Helper()
	a, err := Config{TestURL: base}.App(kind, secrets[kind])
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func eachKind(t *testing.T, test func(t *testing.T, kind string)) {
	for _, kind := range []string{GitHub, GitLab} {
		t.Run(kind, func(t *testing.T) { test(t, kind) })
	}
}

func TestAppFromSecret(t *testing.T) {
	a := testApp(t, GitHub, "")
	if a.Host != "github.com" || a.ID != "42" || a.Name() != "banda" || a.InstallURL() != "https://github.com/apps/banda/installations/new" {
		t.Errorf("got %+v, install at %s", a, a.InstallURL())
	}
	if a := testApp(t, GitLab, ""); a.Host != "gitlab.com" || a.ID != "Iv1.abc" || a.Name() != a.ID {
		t.Errorf("got %+v", a)
	}
	for name, c := range map[string]struct {
		kind string
		data map[string][]byte
	}{
		"no key":               {GitHub, map[string][]byte{"app-id": []byte("1"), "slug": []byte("s"), "client-id": []byte("c"), "client-secret": []byte("x")}},
		"another kind of host": {GitHub, map[string][]byte{"host": []byte("gitlab.com"), "app-id": []byte("1")}},
		"no secret":            {GitLab, map[string][]byte{"application-id": []byte("c")}},
		"a GitHub host":        {GitLab, map[string][]byte{"host": []byte("github.com"), "application-id": []byte("c"), "secret": []byte("s")}},
	} {
		if a, err := (Config{}).App(c.kind, c.data); err == nil || a != nil {
			t.Errorf("%s: accepted", name)
		}
	}
	c := Config{Hosts: map[string]string{"a.corp": GitLab, "z.corp": GitLab, "ghe.corp": GitHub}}
	if got := strings.Join(c.HostsOf(GitLab), " "); got != "gitlab.com a.corp z.corp" {
		t.Errorf("GitLab hosts %s", got)
	}
}

// Each grant asks for its one scope with PKCE, and a token with other scopes
// than asked for (a git token that could call the API), or none, is refused.
func TestGrants(t *testing.T) {
	granted := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Form.Get("code_verifier") != "v" || r.Form.Get("client_secret") != "shh" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"access_token": "a", "refresh_token": "r", "expires_in": 7200, "scope": granted})
	}))
	defer srv.Close()
	for kind, scopes := range map[string][]string{GitHub: {""}, GitLab: {"api", "write_repository"}} {
		a := testApp(t, kind, srv.URL)
		if a.Grants() != len(scopes) {
			t.Fatalf("%s: %d grants", kind, a.Grants())
		}
		for i, scope := range scopes {
			u, _ := url.Parse(a.AuthorizeURL("https://banda/callback", i, "st", "v"))
			q := u.Query()
			if q.Get("scope") != scope || q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" || q.Get("client_id") != "Iv1.abc" ||
				q.Get("state") != "st" || q.Get("client_secret") != "" || q.Get("redirect_uri") != "https://banda/callback" {
				t.Errorf("%s: %s", kind, u)
			}
			for _, granted = range []string{"", "api", "write_repository", "api write_repository"} {
				tok, err := a.Exchange(context.Background(), "https://banda/callback", i, "code", "v")
				if ok := scope == "" || granted == scope; ok != (err == nil) || ok && tok.RefreshToken != "r" {
					t.Errorf("%s asked for %q, granted %q: %v", kind, scope, granted, err)
				}
			}
		}
	}
}

// Only the forge refusing the grant ends a connection. The app's own
// credentials refused is the team's app needing attention; that, rate limits,
// other refusals and outages keep the stored pair.
func TestRefresh(t *testing.T) {
	eachKind(t, func(t *testing.T, kind string) {
		status, body := 0, ""
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			w.Write([]byte(body))
		}))
		defer srv.Close()
		a, ctx := testApp(t, kind, srv.URL), context.Background()
		for _, c := range []struct {
			status int
			body   string
			want   string // revoked, needs attention, or neither
		}{
			{200, `{"error":"bad_refresh_token"}`, "revoked"}, {400, `{"error":"invalid_grant"}`, "revoked"},
			{200, `{"error":"incorrect_client_credentials"}`, "attention"}, {401, `{"error":"invalid_client"}`, "attention"}, {400, `{"error":"unauthorized_client"}`, "attention"},
			{429, `slow down`, ""}, {400, `{"error":"invalid_request"}`, ""}, {403, ``, ""}, {502, `bad gateway`, ""},
		} {
			status, body = c.status, c.body
			_, err := a.Refresh(ctx, "r")
			var fe *Error
			if errors.Is(err, ErrRevoked) != (c.want == "revoked") || c.want != "revoked" && (!errors.As(err, &fe) || fe.Code != connect.CodeUnavailable) {
				t.Errorf("%d %s: %v", c.status, c.body, err)
			}
			if a.Misconfigured() != (c.want == "attention") {
				t.Errorf("%d %s: needs attention %v", c.status, c.body, a.Misconfigured())
			}
			status, body = 200, `{"access_token":"a","refresh_token":"r2","expires_in":7200}`
			if got, err := a.Refresh(ctx, "r"); err != nil || got.RefreshToken != "r2" || time.Until(got.Expiry) < time.Hour || a.Misconfigured() {
				t.Errorf("after %d %s: %+v, %v", c.status, c.body, got, err)
			}
		}
		if _, err := a.Refresh(ctx, ""); !errors.Is(err, ErrRevoked) { // expired, and nothing to renew it with
			t.Errorf("no refresh token: %v", err)
		}
		if _, err := testApp(t, kind, "http://127.0.0.1:1").Refresh(ctx, "r"); err == nil || errors.Is(err, ErrRevoked) {
			t.Errorf("unreachable: %v", err)
		}
	})
}

// A token endpoint that never answers gives up: the user's other calls and
// the pull request poller wait for this one.
func TestTokenEndpointHangs(t *testing.T) {
	done := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-done }))
	defer srv.Close()
	defer close(done)
	httpTimeout = 20 * time.Millisecond
	defer func() { httpTimeout = 30 * time.Second }()
	eachKind(t, func(t *testing.T, kind string) {
		a := testApp(t, kind, srv.URL)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if _, err := a.Refresh(ctx, "r"); err == nil || ctx.Err() != nil {
			t.Errorf("refresh waited for the caller's patience: %v", err)
		}
		if _, err := a.Exchange(ctx, "", 0, "c", "v"); err == nil || ctx.Err() != nil {
			t.Errorf("exchange waited for the caller's patience: %v", err)
		}
	})
}

// Revoking uses the app's credentials: GitHub's takes the access token,
// GitLab's the refresh token, which outlives it. One already gone is fine.
// GitLab's also verifies an application's ID and secret, and its token info
// says whose a token of any scope is.
func TestRevoke(t *testing.T) {
	var revoked string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, secret, basic := r.BasicAuth()
		switch r.Method + " " + r.URL.Path {
		case "DELETE /api/v3/applications/Iv1.abc/grant":
			var in map[string]string
			json.NewDecoder(r.Body).Decode(&in)
			revoked = in["access_token"]
			if !basic || id != "Iv1.abc" || secret != "shh" {
				w.WriteHeader(http.StatusUnauthorized)
			} else if revoked == "gone" {
				w.WriteHeader(http.StatusUnprocessableEntity)
			} else {
				w.WriteHeader(http.StatusNoContent)
			}
		case "POST /oauth/revoke":
			r.ParseForm()
			revoked = r.Form.Get("token")
			if r.Form.Get("client_id") != "Iv1.abc" || r.Form.Get("client_secret") != "shh" {
				w.WriteHeader(http.StatusForbidden)
			}
		case "GET /oauth/token/info":
			if r.Header.Get("Authorization") != "Bearer a" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.Write([]byte(`{"resource_owner_id":42,"scope":["write_repository"],"application":{"uid":"c"}}`))
		}
	}))
	defer srv.Close()
	ctx := context.Background()
	for kind, want := range map[string]string{GitHub: "a", GitLab: "r"} {
		a := testApp(t, kind, srv.URL)
		if err := a.Revoke(ctx, &oauth2.Token{AccessToken: "a", RefreshToken: "r"}); err != nil || revoked != want {
			t.Errorf("%s revoked %q, %v", kind, revoked, err)
		}
		if err := a.Revoke(ctx, &oauth2.Token{AccessToken: "gone"}); err != nil {
			t.Errorf("%s, one already gone: %v", kind, err)
		}
		a.clientSecret = "wrong"
		if err := a.Revoke(ctx, &oauth2.Token{AccessToken: "a"}); err == nil {
			t.Errorf("%s revoked with wrong credentials", kind)
		}
	}
	gl := testApp(t, GitLab, srv.URL)
	if id, err := gl.TokenOwner(ctx, "a"); id != 42 || err != nil {
		t.Errorf("owner: %d, %v", id, err)
	}
	if _, err := gl.TokenOwner(ctx, "other"); Status(err) != http.StatusUnauthorized {
		t.Errorf("owner of a refused token: %v", err)
	}
	if err := gl.Verify(ctx); err != nil {
		t.Errorf("verify: %v", err)
	}
	gl.clientSecret = "wrong"
	var fe *Error
	if err := gl.Verify(ctx); !errors.As(err, &fe) || fe.Code != connect.CodeFailedPrecondition {
		t.Errorf("verify a wrong secret: %v", err)
	}
}
