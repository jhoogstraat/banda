package forge

import (
	"context"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// GitHub Apps: git in sandboxes gets the app's installation tokens, which
// last an hour and reach the thread's repository only. The private key is the
// one long-lived credential; it stays in the API.

// RepoToken is an installation token for one repository.
type RepoToken struct {
	Token   string
	Expires time.Time
}

// parseKey reads the app's private key: GitHub hands out PKCS#1 PEM.
func parseKey(b []byte) (*rsa.PrivateKey, error) {
	block, _ := pem.Decode(b)
	if block == nil {
		return nil, errors.New("its private-key isn't PEM")
	}
	if k, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
		return k, nil
	}
	k, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if rk, ok := k.(*rsa.PrivateKey); err == nil && ok {
		return rk, nil
	}
	return nil, errors.New("its private-key isn't an RSA key")
}

// URL is the app's page on GitHub, InstallURL where accounts install it.
func (a *App) URL() string        { return a.base + "/apps/" + a.Slug }
func (a *App) InstallURL() string { return a.URL() + "/installations/new" }

// AppPermissions are what the app asks for: what internal/forge/github.go
// calls need (pull requests, their checks and statuses), pushing
// (contents) and pushing workflow files (workflows), which branches that
// touch .github/workflows need.
var AppPermissions = map[string]string{"contents": "write", "metadata": "read", "pull_requests": "write", "checks": "read",
	"statuses": "read", "workflows": "write"}

// Manifest is the GitHub App manifest Banda posts to the forge: private, its
// webhook off, OAuth back to publicURL/github/callback, and after the
// conversion back to publicURL/github/app; installing returns to
// publicURL/github/installed, which goes on to Settings.
func Manifest(name, publicURL string) string {
	b, _ := json.Marshal(map[string]any{
		"name": name, "url": publicURL, "public": false,
		"redirect_url":             publicURL + "/github/app",
		"callback_urls":            []string{publicURL + "/github/callback"},
		"setup_url":                publicURL + "/github/installed",
		"setup_on_update":          true,
		"request_oauth_on_install": false,
		"hook_attributes":          map[string]any{"url": publicURL + "/github/webhook", "active": false},
		"default_permissions":      AppPermissions,
		"default_events":           []string{},
	})
	return string(b)
}

// NewAppURL is where the browser posts the manifest: the user's own apps, or an organization's.
func (c Config) NewAppURL(host, org, state string) string {
	path := "/settings/apps/new"
	if org != "" {
		path = "/organizations/" + url.PathEscape(org) + path
	}
	return c.Base(host) + path + "?" + url.Values{"state": {state}}.Encode()
}

// NewApp is the app the forge made from Banda's manifest, as the forge
// describes it.
type NewApp struct {
	Data        map[string][]byte // its Secret's
	Owner       string
	Personal    bool // owned by a user account, not an organization
	Permissions map[string]string
	Events      []string
}

// ConvertManifest exchanges the code the forge returned for the new app's
// keys and what the forge says the app is.
func (c Config) ConvertManifest(ctx context.Context, host, code string) (*NewApp, error) {
	var v struct {
		ID           int64
		Slug, PEM    string
		ClientID     string `json:"client_id"`
		ClientSecret string `json:"client_secret"`
		Owner        account
		Permissions  map[string]string
		Events       []string
	}
	api := newClient(GitHub, c.Base(host), Token{Fix: "create the app again"})
	api.auth = ""
	if err := api.do(ctx, http.MethodPost, "/app-manifests/"+url.PathEscape(code)+"/conversions", nil, &v); err != nil {
		return nil, err
	}
	return &NewApp{Data: map[string][]byte{"host": []byte(host), "app-id": []byte(strconv.FormatInt(v.ID, 10)), "slug": []byte(v.Slug),
		"client-id": []byte(v.ClientID), "client-secret": []byte(v.ClientSecret), "private-key": []byte(v.PEM)},
		Owner: v.Owner.Login, Personal: v.Owner.Type == "User", Permissions: v.Permissions, Events: v.Events}, nil
}

// Differs says how the new app differs from what Banda asked for (Manifest,
// for publicURL, owned by org or, without one, a user account): "" if it
// doesn't. A manifest can be posted to the forge by anyone with a state, so
// what comes back is checked, not trusted. The forge doesn't say whether an
// app is public or its webhook active, so it asks: a private app's page is
// not found without signing in, and a webhook may only point back at Banda.
func (a *App) Differs(ctx context.Context, n *NewApp, publicURL, org string) (string, error) {
	var why []string
	if !maps.Equal(n.Permissions, AppPermissions) {
		why = append(why, "other permissions")
	}
	if len(n.Events) > 0 {
		why = append(why, "webhook events")
	}
	switch {
	case org != "" && (n.Personal || !strings.EqualFold(n.Owner, org)):
		why = append(why, fmt.Sprintf("owned by %s, not the organization %s", n.Owner, org))
	case org == "" && !n.Personal:
		why = append(why, fmt.Sprintf("owned by the organization %s, not a personal account", n.Owner))
	}
	anyone := a.api("")
	anyone.auth = ""
	err := anyone.do(ctx, http.MethodGet, "/apps/"+url.PathEscape(a.Slug), nil, nil)
	if err == nil {
		why = append(why, "public")
	} else if Status(err) == 0 || Status(err) >= 500 { // no answer to go by
		return "", err
	}
	var hook struct{ URL string }
	err = a.asApp(ctx, http.MethodGet, "/app/hook/config", nil, &hook)
	if err != nil && Status(err) != http.StatusNotFound { // not found: it has none
		return "", err
	}
	if hook.URL != "" && hook.URL != publicURL+"/github/webhook" {
		why = append(why, "a webhook to "+hook.URL)
	}
	return strings.Join(why, ", "), nil
}

// SettingsURL is the app's settings on the forge, where its owner deletes it.
func (a *App) SettingsURL(owner string, personal bool) string {
	if personal {
		return a.base + "/settings/apps/" + a.Slug
	}
	return a.base + "/organizations/" + url.PathEscape(owner) + "/settings/apps/" + a.Slug
}

// JWT authenticates as the app: RS256, issued 60 s ago against clock drift,
// valid for 10 minutes from then, GitHub's maximum.
func (a *App) JWT(now time.Time) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: a.key}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(jwt.Claims{Issuer: a.clientID, IssuedAt: jwt.NewNumericDate(now.Add(-time.Minute)),
		Expiry: jwt.NewNumericDate(now.Add(9 * time.Minute))}).Serialize()
}

const appFix = "check the GitHub App in Settings"

// asApp calls GitHub's API as the app.
func (a *App) asApp(ctx context.Context, method, path string, in, out any) error {
	token, err := a.JWT(time.Now())
	if err != nil {
		return err
	}
	return newClient(GitHub, a.base, Token{Value: token, Fix: appFix}).do(ctx, method, path, in, out)
}

// ErrNotInstalled: the app isn't installed on the repository's owner, or not for that repository.
var ErrNotInstalled = errors.New("the GitHub App isn't installed for this repository")

// Installation finds the installation that reaches owner/name.
// ponytail: cached for 5 minutes per repository; an uninstall within them shows when minting a token fails (RepoToken).
func (a *App) Installation(ctx context.Context, owner, name string) (int64, error) {
	return a.installs.get(owner+"/"+name, func() (int64, time.Time, error) {
		var got struct{ ID int64 }
		err := a.asApp(ctx, http.MethodGet, "/repos/"+url.PathEscape(owner)+"/"+url.PathEscape(name)+"/installation", nil, &got)
		if Status(err) == http.StatusNotFound {
			err = ErrNotInstalled
		}
		return got.ID, time.Now().Add(5 * time.Minute), err
	})
}

// mint makes an installation token for the repositories (none: all of the
// installation's) with the permissions.
func (a *App) mint(ctx context.Context, installation int64, repos []string, permissions map[string]string) (RepoToken, error) {
	ask := map[string]any{"permissions": permissions}
	if repos != nil {
		ask["repositories"] = repos
	}
	var got struct {
		Token   string
		Expires time.Time `json:"expires_at"`
	}
	err := a.asApp(ctx, http.MethodPost, fmt.Sprintf("/app/installations/%d/access_tokens", installation), ask, &got)
	return RepoToken{got.Token, got.Expires}, err
}

// RepoToken mints an installation token for one repository: contents to
// write (and workflows) or only read, and metadata. Tokens last an hour; one
// is reused for the same thread until 10 minutes before it expires, so a
// token one thread's agent revokes or leaks is no other thread's. An
// installation gone, or without the repository, is ErrNotInstalled.
func (a *App) RepoToken(ctx context.Context, thread string, installation int64, repo string, write bool) (RepoToken, error) {
	return a.tokens.get(fmt.Sprintf("%s %d %s %t", thread, installation, repo, write), func() (RepoToken, time.Time, error) {
		permissions := map[string]string{"contents": "read", "metadata": "read"}
		if write {
			permissions = map[string]string{"contents": "write", "metadata": "read", "workflows": "write"}
		}
		t, err := a.mint(ctx, installation, []string{repo}, permissions)
		// GitHub's 422 is also for a permission the installation hasn't granted: its message says so then.
		if s := Status(err); s == http.StatusNotFound || s == http.StatusUnprocessableEntity && strings.Contains(err.Error(), "repository") {
			a.installs.clear() // asked afresh next time
			err = ErrNotInstalled
		}
		return t, t.Expires.Add(-10 * time.Minute), err
	})
}

// Owner is the account that owns the app now (it can be transferred), and
// whether it is a user's.
func (a *App) Owner(ctx context.Context) (login string, personal bool, err error) {
	var app struct{ Owner account }
	err = a.asApp(ctx, http.MethodGet, "/app", nil, &app)
	return app.Owner.Login, app.Owner.Type == "User", err
}

// Installations lists the accounts the app is installed on, as of the last
// minute, or now if fresh.
func (a *App) Installations(ctx context.Context, fresh bool) ([]*bandav1.GitHubInstallation, error) {
	if fresh {
		a.installations.clear()
	}
	return a.installations.get("", func() ([]*bandav1.GitHubInstallation, time.Time, error) {
		list, err := a.listInstallations(ctx)
		if len(list) == 0 { // that is when someone is about to install it: not kept
			return nil, time.Time{}, err
		}
		return list, time.Now().Add(time.Minute), err
	})
}

// ponytail: the first 100; counting a selection mints a token per installation.
func (a *App) listInstallations(ctx context.Context) ([]*bandav1.GitHubInstallation, error) {
	var list []struct {
		ID        int64
		Account   account
		Selection string `json:"repository_selection"`
		HTMLURL   string `json:"html_url"`
	}
	if err := a.asApp(ctx, http.MethodGet, "/app/installations?per_page=100", nil, &list); err != nil {
		return nil, err
	}
	out := make([]*bandav1.GitHubInstallation, len(list))
	var counts []func() error
	for i, in := range list {
		out[i] = &bandav1.GitHubInstallation{Account: in.Account.Login, AvatarUrl: in.Account.AvatarURL, AllRepositories: in.Selection == "all", ManageUrl: in.HTMLURL}
		if out[i].AllRepositories {
			continue
		}
		counts = append(counts, func() error {
			t, err := a.mint(ctx, in.ID, nil, map[string]string{"metadata": "read"})
			if err != nil {
				return err
			}
			var repos struct {
				Total int32 `json:"total_count"`
			}
			err = newClient(GitHub, a.base, Token{Value: t.Token, Fix: appFix}).do(ctx, http.MethodGet, "/installation/repositories?per_page=1", nil, &repos)
			out[i].Repositories = repos.Total
			return err
		})
	}
	return out, together(counts...)
}

// Access is what the user with this access token may do with a repository:
// "write", "read" or "" (none, or the app can't see it), as of the last 5
// minutes. Kept by token, so that a new connection asks GitHub afresh, and
// none isn't kept: it ends as soon as the app is installed there.
func (a *App) Access(ctx context.Context, access, owner, name string) (string, error) {
	return a.access.get(access+" "+owner+"/"+name, func() (may string, until time.Time, err error) {
		var repo struct {
			Permissions struct{ Push, Pull bool }
		}
		err = a.api(access).do(ctx, http.MethodGet, "/repos/"+url.PathEscape(owner)+"/"+url.PathEscape(name), nil, &repo)
		if Status(err) == http.StatusNotFound {
			err = nil
		}
		if repo.Permissions.Push {
			may = "write"
		} else if repo.Permissions.Pull {
			may = "read"
		} else {
			return "", time.Time{}, err
		}
		return may, time.Now().Add(5 * time.Minute), err
	})
}
