package forge

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/oauth2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// The team's app on a forge host, which its users connect their accounts to
// with OAuth: a GitHub App (github_app.go), or a GitLab application someone
// made by hand. Forge calls go out with each user's own token. Its secrets
// and the users' refresh tokens stay in the API.
//
// GitLab has no installation tokens, so a user authorizes its application
// twice: once with api (merge requests, the repo picker; the token stays in
// the API) and once with write_repository only, whose token is the one git
// in sandboxes gets. GitLab (Doorkeeper, without reuse_access_token) keeps
// the two grants and their refresh tokens apart, so neither can reach the
// other's powers. GitLab can't narrow a user's token to one project: the git
// token reaches every project its owner can push to, for at most two hours,
// over git only.

// kind is what differs between the forges' apps.
type kind struct {
	name, app        string // the forge, and what it calls an app
	host             string // the hosted forge
	authorize, token string // OAuth endpoints, on the host
	// scopes are the grants a user gives, one after the other: the API's
	// first. GitHub's app has permissions instead of scopes.
	scopes []string
	// secret are the keys the app's Kubernetes Secret needs beside "host".
	secret []string
}

var kinds = map[string]kind{
	GitHub: {"GitHub", "GitHub App", "github.com", "/login/oauth/authorize", "/login/oauth/access_token", []string{""},
		[]string{"app-id", "slug", "client-id", "client-secret", "private-key"}},
	GitLab: {"GitLab", "GitLab application", "gitlab.com", "/oauth/authorize", "/oauth/token", []string{"api", "write_repository"},
		[]string{"application-id", "secret"}},
}

// Name is what people call the forge kind.
func Name(kind string) string { return kinds[kind].name }

// AppName is what the forge kind calls an app.
func AppName(kind string) string { return kinds[kind].app }

// HostsOf are the hosts of that kind Banda knows, the hosted forge first.
func (c Config) HostsOf(kind string) []string {
	var hosts []string
	for host, k := range c.Known() {
		if k == kind {
			hosts = append(hosts, host)
		}
	}
	slices.Sort(hosts)
	hosted := kinds[kind].host
	if i := slices.Index(hosts, hosted); i > 0 {
		hosts = slices.Insert(slices.Delete(hosts, i, i+1), 0, hosted)
	}
	return hosts
}

// App is the team's app on a forge host, read from its Secret.
type App struct {
	Kind, Host string
	ID         string // GitHub's number, GitLab's Application ID
	Slug       string // GitHub's name for it in URLs

	clientID, clientSecret string
	base                   string // https://<host>, or the test's fake
	misconfigured          atomic.Bool

	// GitHub's.
	key           *rsa.PrivateKey
	installations cache[[]*bandav1.GitHubInstallation]
	installs      cache[int64]     // by owner/name
	tokens        cache[RepoToken] // by thread, installation, repo and access
	access        cache[string]    // by user and owner/name
}

// cache keeps answers of the forge until they expire.
// ponytail: emptied whole at 5000; a team has far fewer users, repositories and running threads.
type cache[T any] struct {
	mu sync.Mutex
	m  map[string]cached[T]
}

type cached[T any] struct {
	value T
	until time.Time
}

// get is the answer kept under key, or what ask says now and until when to keep it.
func (c *cache[T]) get(key string, ask func() (T, time.Time, error)) (T, error) {
	c.mu.Lock()
	got, ok := c.m[key]
	c.mu.Unlock()
	if ok && time.Now().Before(got.until) {
		return got.value, nil
	}
	value, until, err := ask()
	if err != nil {
		return value, err
	}
	c.mu.Lock()
	if c.m == nil || len(c.m) >= 5000 {
		c.m = map[string]cached[T]{}
	}
	c.m[key] = cached[T]{value, until}
	c.mu.Unlock()
	return value, nil
}

func (c *cache[T]) clear() {
	c.mu.Lock()
	clear(c.m)
	c.mu.Unlock()
}

// App reads an app from its Secret's data, made by Banda or by hand (Helm,
// GitOps).
func (c Config) App(kind string, data map[string][]byte) (*App, error) {
	get := func(key string) string { return strings.TrimSpace(string(data[key])) }
	k := kinds[kind]
	a := &App{Kind: kind, Host: strings.ToLower(cmp.Or(get("host"), k.host))}
	if c.Known()[a.Host] != kind {
		return nil, fmt.Errorf("%s isn't a %s host: name it in FORGE_HOSTS as %s=%s", a.Host, k.name, a.Host, kind)
	}
	for _, key := range k.secret {
		if get(key) == "" {
			return nil, fmt.Errorf("it needs %s", strings.Join(k.secret, ", "))
		}
	}
	a.base = c.Base(a.Host)
	if kind == GitLab {
		a.ID, a.clientID, a.clientSecret = get("application-id"), get("application-id"), get("secret")
		return a, nil
	}
	a.ID, a.Slug, a.clientID, a.clientSecret = get("app-id"), get("slug"), get("client-id"), get("client-secret")
	if _, err := strconv.ParseInt(a.ID, 10, 64); err != nil {
		return nil, errors.New("app-id isn't an app id")
	}
	var err error
	if a.key, err = parseKey(data["private-key"]); err != nil {
		return nil, err
	}
	return a, nil
}

// Is says whether a and b are the same app, Same whether nothing about it
// changed either.
func (a *App) Is(b *App) bool { return a.Kind == b.Kind && a.Host == b.Host && a.ID == b.ID }

func (a *App) Same(b *App) bool { return a.Is(b) && a.clientSecret == b.clientSecret }

// Name is what the app is called: GitHub's by its slug, GitLab's by its ID.
func (a *App) Name() string { return cmp.Or(a.Slug, a.ID) }

// Misconfigured: the forge refused the app's ID or secret on the last refresh.
func (a *App) Misconfigured() bool { return a.misconfigured.Load() }

// Grants is how many grants a user gives the app, one after the other. The
// first one's token is the API's, GitLab's second git's.
func (a *App) Grants() int { return len(kinds[a.Kind].scopes) }

func (a *App) oauth(redirect string, grant int) *oauth2.Config {
	k := kinds[a.Kind]
	c := &oauth2.Config{ClientID: a.clientID, ClientSecret: a.clientSecret, RedirectURL: redirect,
		Endpoint: oauth2.Endpoint{AuthURL: a.base + k.authorize, TokenURL: a.base + k.token, AuthStyle: oauth2.AuthStyleInParams}}
	if k.scopes[grant] != "" {
		c.Scopes = []string{k.scopes[grant]}
	}
	return c
}

// AuthorizeURL sends a user to the forge for a grant, with PKCE (S256).
func (a *App) AuthorizeURL(redirect string, grant int, state, verifier string) string {
	return a.oauth(redirect, grant).AuthCodeURL(state, oauth2.S256ChallengeOption(verifier))
}

// withTimeout makes oauth2 use a client with a timeout, which its default has
// not: a hanging token endpoint would hold the user's lock for good.
func withTimeout(ctx context.Context) context.Context {
	return context.WithValue(ctx, oauth2.HTTPClient, httpClient())
}

// Exchange turns the code from the OAuth flow into the grant's token, which
// must have exactly the scope asked for: a token for git must not do more.
func (a *App) Exchange(ctx context.Context, redirect string, grant int, code, verifier string) (*oauth2.Token, error) {
	t, err := a.oauth(redirect, grant).Exchange(withTimeout(ctx), code, oauth2.VerifierOption(verifier))
	if err != nil {
		return nil, err
	}
	want := kinds[a.Kind].scopes[grant]
	if got, _ := t.Extra("scope").(string); want != "" && got != want {
		return nil, fmt.Errorf("%s granted %q, not %q", kinds[a.Kind].name, got, want)
	}
	return t, nil
}

// ErrRevoked: the forge refused a user's connection for good (revoked, expired, used).
var ErrRevoked = errors.New("the forge no longer accepts this connection")

// Refresh trades a refresh token, which the forge then refuses, for a new
// access and refresh token. Only the forge refusing the grant is ErrRevoked;
// anything else (the app's own credentials refused, rate limits, outages)
// leaves the connection as it is.
func (a *App) Refresh(ctx context.Context, refresh string) (*oauth2.Token, error) {
	if refresh == "" { // nothing to renew it with
		return nil, ErrRevoked
	}
	t, err := a.oauth("", 0).TokenSource(withTimeout(ctx), &oauth2.Token{RefreshToken: refresh}).Token()
	if err == nil {
		a.misconfigured.Store(false)
		return t, nil
	}
	name := kinds[a.Kind].name
	var re *oauth2.RetrieveError
	if errors.As(err, &re) {
		switch re.ErrorCode {
		case "bad_refresh_token", "invalid_grant":
			return nil, ErrRevoked
		case "incorrect_client_credentials", "invalid_client", "unauthorized_client":
			if !a.misconfigured.Swap(true) { // logged once
				slog.Error(name+" refused the app's id or secret: check its Secret", "host", a.Host, "app", a.Name(), "error", re.ErrorCode)
			}
			if a.Kind == GitLab {
				return nil, &Error{Code: Unavailable, Msg: "the team's GitLab application for " + a.Host + " needs attention, so your connection can't be renewed: see GitLab in Settings"}
			}
			return nil, &Error{Code: Unavailable, Msg: "GitHub refused the team's GitHub App, so your connection can't be renewed: check the app in Settings"}
		}
	}
	return nil, &Error{Code: Unavailable, Msg: name + " couldn't renew your connection just now: try again in a minute"}
}

// api calls the forge's API with a user's token.
func (a *App) api(access string) client {
	return newClient(a.Kind, a.base, Token{Value: access, Fix: "reconnect " + kinds[a.Kind].name + " in Settings"})
}

// Account is a user of the forge.
type Account struct {
	ID               int64
	Login, AvatarURL string
}

// Account is who a user's (API) token belongs to.
func (a *App) Account(ctx context.Context, access string) (Account, error) {
	var u struct {
		ID              int64
		Login, Username string // GitHub's, GitLab's
		AvatarURL       string `json:"avatar_url"`
	}
	err := a.api(access).do(ctx, http.MethodGet, "/user", nil, &u)
	return Account{u.ID, u.Login + u.Username, u.AvatarURL}, err
}

// TokenOwner is the GitLab user id a token belongs to: Doorkeeper's
// /oauth/token/info takes a token of any scope, which the API doesn't.
func (a *App) TokenOwner(ctx context.Context, access string) (int64, error) {
	var info struct {
		Owner int64 `json:"resource_owner_id"`
	}
	c := a.api(access)
	c.root = a.base
	err := c.do(ctx, http.MethodGet, "/oauth/token/info", nil, &info)
	if err == nil && info.Owner == 0 {
		err = errors.New("GitLab's token info has no resource owner")
	}
	return info.Owner, err
}

// Revoke ends the grant a token is from, on the forge; one already gone is
// fine. GitHub's ends all the user's tokens for the app. GitLab's goes by the
// refresh token, which outlives the access token.
func (a *App) Revoke(ctx context.Context, t *oauth2.Token) error {
	if a.Kind == GitLab {
		return a.revokeGitLab(ctx, cmp.Or(t.RefreshToken, t.AccessToken))
	}
	c := a.api("")
	c.auth, c.fix = "Basic "+base64.StdEncoding.EncodeToString([]byte(a.clientID+":"+a.clientSecret)), appFix
	err := c.do(ctx, http.MethodDelete, "/applications/"+url.PathEscape(a.clientID)+"/grant", map[string]string{"access_token": t.AccessToken}, nil)
	if s := Status(err); s == http.StatusNotFound || s == http.StatusUnprocessableEntity {
		return nil
	}
	return err
}

func (a *App) revokeGitLab(ctx context.Context, token string) error {
	c := client{name: "GitLab", root: a.base, fix: "check the GitLab application in Settings"}
	return c.do(ctx, http.MethodPost, "/oauth/revoke", url.Values{"token": {token}, "client_id": {a.clientID}, "client_secret": {a.clientSecret}}, nil)
}

// Verify checks a GitLab application's ID and secret without side effects:
// GitLab answers a revocation of a token that doesn't exist with 200 for the
// right credentials and refuses wrong ones (Doorkeeper's
// validate_presence_of_client).
func (a *App) Verify(ctx context.Context) error {
	err := a.revokeGitLab(ctx, "banda-verify-"+rand.Text())
	if s := Status(err); s == http.StatusUnauthorized || s == http.StatusForbidden {
		return &Error{Code: Refused, Msg: "GitLab doesn't know that Application ID and Secret on " + a.Host + ": copy both again from the application's page."}
	}
	return err
}
