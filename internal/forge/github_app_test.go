package forge

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

// The JWT is RS256 by the app's key, issued a minute ago against clock drift
// and valid at most 10 minutes from then.
func TestAppJWT(t *testing.T) {
	now := time.Now()
	token, err := testApp(t, GitHub, "").JWT(now)
	if err != nil {
		t.Fatal(err)
	}
	signed, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{jose.RS256})
	if err != nil {
		t.Fatal(err)
	}
	var claims jwt.Claims
	if err := signed.Claims(&testKey.PublicKey, &claims); err != nil {
		t.Fatalf("signature: %v", err)
	}
	if issued, until := claims.IssuedAt.Time(), claims.Expiry.Time(); claims.Issuer != "Iv1.abc" || issued.Unix() != now.Unix()-60 || until.Sub(issued) > 10*time.Minute || until.Before(now) {
		t.Errorf("claims %+v", claims)
	}
}

// An installation token reaches one repository: write (with workflows) or
// read. It is reused until 10 minutes before it expires.
func TestRepoToken(t *testing.T) {
	expires := time.Hour
	mints := 0
	f, base := newFake(t, map[string]any{
		"POST /api/v3/app/installations/7/access_tokens": func(r *http.Request) (int, any) {
			mints++
			return http.StatusCreated, map[string]any{"token": "ghs_" + strings.Repeat("x", 36), "expires_at": time.Now().Add(expires).Format(time.RFC3339)}
		},
	})
	a := testApp(t, GitHub, base)
	ctx := context.Background()
	for range 2 {
		if tok, err := a.RepoToken(ctx, "th", 7, "r", true); err != nil || !strings.HasPrefix(tok.Token, "ghs_") {
			t.Fatalf("got %+v, %v", tok, err)
		}
	}
	if mints != 1 {
		t.Errorf("minted %d tokens for one repository, want 1", mints)
	}
	if !strings.HasPrefix(f.auth[0], "Bearer ey") {
		t.Errorf("authenticated with %q, want the app's JWT", f.auth[0])
	}
	body, _ := json.Marshal(f.posted["POST /api/v3/app/installations/7/access_tokens"])
	if want := `{"permissions":{"contents":"write","metadata":"read","workflows":"write"},"repositories":["r"]}`; string(body) != want {
		t.Errorf("asked for %s, want %s", body, want)
	}
	a.RepoToken(ctx, "th", 7, "r", false)
	body, _ = json.Marshal(f.posted["POST /api/v3/app/installations/7/access_tokens"])
	if want := `{"permissions":{"contents":"read","metadata":"read"},"repositories":["r"]}`; string(body) != want || mints != 2 {
		t.Errorf("read: asked for %s (%d mints), want %s", body, mints, want)
	}
	if tok, _ := a.RepoToken(ctx, "another thread", 7, "r", false); mints != 3 || tok.Token == "" {
		t.Errorf("%d mints: another thread got the first thread's token", mints)
	}
	expires = 5 * time.Minute // within the 10 minutes: never reused
	a.RepoToken(ctx, "th", 7, "other", true)
	a.RepoToken(ctx, "th", 7, "other", true)
	if mints != 5 {
		t.Errorf("%d mints, want a new token for one about to expire", mints)
	}
}

// The lookup is cached; an app uninstalled meanwhile is found out when its
// token can't be minted, and then looked up afresh.
func TestInstallation(t *testing.T) {
	calls := 0
	f, base := newFake(t, map[string]any{
		"GET /api/v3/repos/o/r/installation": func(*http.Request) (int, any) { calls++; return http.StatusOK, map[string]any{"id": 7} },
	})
	a, ctx := testApp(t, GitHub, base), context.Background()
	for range 2 {
		if id, err := a.Installation(ctx, "o", "r"); id != 7 || err != nil {
			t.Fatalf("got %d, %v", id, err)
		}
	}
	if calls != 1 {
		t.Errorf("%d lookups, want 1 (cached)", calls)
	}
	if _, err := a.Installation(ctx, "o", "x"); !errors.Is(err, ErrNotInstalled) {
		t.Errorf("not installed: %v", err)
	}
	if _, err := a.RepoToken(ctx, "th", 7, "r", true); !errors.Is(err, ErrNotInstalled) { // no such route: 404, as GitHub answers
		t.Errorf("uninstalled: %v", err)
	}
	if a.Installation(ctx, "o", "r"); calls != 2 {
		t.Errorf("%d lookups, want another after the uninstall", calls)
	}
	// Installed, but not for the repository, or without a permission Banda asks for: only the first is "not installed".
	mint := func(says string) error {
		f.routes["POST /api/v3/app/installations/7/access_tokens"] = func(*http.Request) (int, any) {
			return http.StatusUnprocessableEntity, map[string]any{"message": says}
		}
		_, err := a.RepoToken(ctx, "th", 7, "r", true)
		return err
	}
	if err := mint("There is at least one repository that does not exist or is not accessible to the parent installation."); !errors.Is(err, ErrNotInstalled) {
		t.Errorf("not for this repository: %v", err)
	}
	if err := mint("The permissions requested are not granted to this installation."); errors.Is(err, ErrNotInstalled) || !strings.Contains(err.Error(), "permissions requested are not granted") {
		t.Errorf("without a permission: %v", err)
	}
}

// The app from a manifest is kept only as Banda asked for it: private, its
// permissions exactly, no events, no webhook elsewhere, owned as asked.
func TestDiffers(t *testing.T) {
	public, hook := false, ""
	_, base := newFake(t, map[string]any{
		"GET /api/v3/apps/banda": func(r *http.Request) (int, any) {
			if public && r.Header.Get("Authorization") == "" {
				return http.StatusOK, map[string]any{"slug": "banda"}
			}
			return http.StatusNotFound, map[string]any{"message": "Not Found"}
		},
		"GET /api/v3/app/hook/config": func(*http.Request) (int, any) { return http.StatusOK, map[string]any{"url": hook} },
	})
	a := testApp(t, GitHub, base)
	ctx := context.Background()
	asked := func() *NewApp { return &NewApp{Owner: "acme", Permissions: maps.Clone(AppPermissions)} }
	if why, err := a.Differs(ctx, asked(), "https://b.example", "ACME"); why != "" || err != nil {
		t.Fatalf("as asked: %q, %v", why, err)
	}
	more := asked()
	more.Permissions["administration"] = "write"
	events := asked()
	events.Events = []string{"push"}
	personal := asked()
	personal.Personal = true
	for name, c := range map[string]struct {
		n         *NewApp
		org, want string
		public    bool
		hook      string
	}{
		"more permissions":        {more, "acme", "other permissions", false, ""},
		"fewer permissions":       {&NewApp{Owner: "acme", Permissions: map[string]string{"contents": "write"}}, "acme", "other permissions", false, ""},
		"events":                  {events, "acme", "webhook events", false, ""},
		"another organization":    {asked(), "other", "owned by acme, not the organization other", false, ""},
		"a user, not the org":     {personal, "acme", "owned by acme, not the organization acme", false, ""},
		"an org, not a user":      {asked(), "", "owned by the organization acme, not a personal account", false, ""},
		"public":                  {asked(), "acme", "public", true, ""},
		"a webhook elsewhere":     {asked(), "acme", "a webhook to https://evil.example/hook", false, "https://evil.example/hook"},
		"Banda's webhook is fine": {asked(), "acme", "", false, "https://b.example/github/webhook"},
	} {
		public, hook = c.public, c.hook
		if why, err := a.Differs(ctx, c.n, "https://b.example", c.org); why != c.want || err != nil {
			t.Errorf("%s: %q, %v; want %q", name, why, err, c.want)
		}
	}
}

func TestManifest(t *testing.T) {
	var m struct {
		Public      bool
		RedirectURL string                `json:"redirect_url"`
		Hook        struct{ Active bool } `json:"hook_attributes"`
		Permissions map[string]string     `json:"default_permissions"`
		Events      []string              `json:"default_events"`
	}
	if err := json.Unmarshal([]byte(Manifest("Banda (b.example)", "https://b.example")), &m); err != nil {
		t.Fatal(err)
	}
	if m.Public || m.Hook.Active || len(m.Events) != 0 || m.RedirectURL != "https://b.example/github/app" ||
		m.Permissions["workflows"] != "write" || m.Permissions["contents"] != "write" || len(m.Permissions) != 6 {
		t.Errorf("manifest %+v", m)
	}
	if got := (Config{}).NewAppURL("github.com", "acme", "s"); got != "https://github.com/organizations/acme/settings/apps/new?state=s" {
		t.Errorf("NewAppURL: %s", got)
	}
}

// What a user's token may do with a repository: push is write, pull read,
// and a repository the app doesn't reach (404) nothing. Each token asks once
// per repository within 5 minutes: whoever connected anew gets no old answer.
// Nothing is asked again each time: the app may be installed by then.
func TestAccess(t *testing.T) {
	calls, push, installed := 0, true, false
	_, base := newFake(t, map[string]any{
		"GET /api/v3/repos/o/w": func(r *http.Request) (int, any) {
			calls++
			if r.Header.Get("Authorization") == "Bearer ghu_bad" {
				return http.StatusUnauthorized, map[string]any{"message": "Bad credentials"}
			}
			return http.StatusOK, map[string]any{"permissions": map[string]bool{"push": push, "pull": true}}
		},
		"GET /api/v3/repos/o/r": map[string]any{"permissions": map[string]bool{"pull": true}},
		"GET /api/v3/repos/o/n": map[string]any{"permissions": map[string]bool{}},
		"GET /api/v3/repos/o/later": func(*http.Request) (int, any) {
			if !installed {
				return http.StatusNotFound, map[string]any{"message": "Not Found"}
			}
			return http.StatusOK, map[string]any{"permissions": map[string]bool{"push": true}}
		},
	})
	a, ctx := testApp(t, GitHub, base), context.Background()
	for range 2 {
		for name, want := range map[string]string{"w": "write", "r": "read", "n": "", "missing": "", "later": ""} {
			if got, err := a.Access(ctx, "ghu_x", "o", name); got != want || err != nil {
				t.Errorf("%s: got %q, %v; want %q", name, got, err, want)
			}
		}
	}
	if calls != 1 {
		t.Errorf("%d calls, want 1", calls)
	}
	installed = true
	if got, err := a.Access(ctx, "ghu_x", "o", "later"); got != "write" || err != nil {
		t.Errorf("once the app is installed: got %q, %v; want write", got, err)
	}
	push = false
	if got, err := a.Access(ctx, "ghu_new", "o", "w"); got != "read" || err != nil {
		t.Errorf("connected anew after losing push: got %q, %v; want read", got, err)
	}
	if _, err := a.Access(ctx, "ghu_bad", "o", "w"); Status(err) != http.StatusUnauthorized {
		t.Errorf("a refused token got another one's answer: %v", err)
	}
}
