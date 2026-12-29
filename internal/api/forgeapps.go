package api

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/forge"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
)

// The team's apps on forges (internal/forge/app.go): one GitHub App, and an
// application per GitLab host. Anyone signed in sets them up from Settings,
// as with team secrets. Their keys are in Secrets no pod mounts, Postgres
// keeps only who and when, and nothing here logs or returns a key.

// GitHubAppSecret names the GitHub App's Secret and GitLabAppSecret prefixes
// the GitLab applications' (+ host). Tests running APIs side by side in one
// namespace give each its own (TEST_GITHUB_APP_SECRET, TEST_GITLAB_APP_SECRET).
var (
	GitHubAppSecret = "banda-github-app"
	GitLabAppSecret = "banda-gitlab-app-"
)

// appSecret is the name of the Secret of the app that serves host: a port
// (FORGE_HOSTS' host:port) becomes -port, as Kubernetes names have no colon.
func appSecret(kind, host string) string {
	if kind == forge.GitHub {
		return GitHubAppSecret
	}
	return GitLabAppSecret + strings.ReplaceAll(host, ":", "-")
}

// forges is what the API keeps in memory about apps and connections.
type forges struct {
	mu       sync.Mutex
	slots    map[string]*appSlot // by the app's Secret
	pending  map[string]pendingGrants
	refusals map[string]refusal // by user
	key      signer             // OAuth and manifest states
	tokens   *tokenKeeper
}

// appSlot is one Secret's app. Its lock is held while the app is read or
// changed, connections to the one before ended included.
type appSlot struct {
	mu  sync.Mutex
	app *forge.App
	err error
	at  time.Time
}

// refusal is what was wrong with the GitHub App a user last created and Banda
// refused.
// ponytail: in memory, said for an hour; lost on a restart, when it is on GitHub still.
type refusal struct {
	r  *bandav1.GitHubAppRefusal
	at time.Time
}

func newForges(sb *sandbox.Client) *forges {
	return &forges{slots: map[string]*appSlot{}, pending: map[string]pendingGrants{}, refusals: map[string]refusal{},
		key: signer(rand.Text()), tokens: newTokenKeeper(sb)}
}

func (f *forges) slot(kind, host string) *appSlot {
	f.mu.Lock()
	defer f.mu.Unlock()
	name := appSecret(kind, host)
	if f.slots[name] == nil {
		f.slots[name] = &appSlot{}
	}
	return f.slots[name]
}

// app is the team's app for host (GitHub: whichever host it is on), nil if
// there is none, read from its Secret at most every 30 s (one made by hand
// applies within that). An unusable Secret is an error, which Settings shows.
// Another app in its place ends the connections to the one before.
// ponytail: noticed by this API while running; connections to an app replaced by hand while it was down end when the forge refuses them.
func (s *Service) app(ctx context.Context, kind, host string) (*forge.App, error) {
	slot := s.forges.slot(kind, host)
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if !slot.at.IsZero() && time.Since(slot.at) < 30*time.Second {
		return slot.app, slot.err
	}
	data, err := s.sandboxes.Secret(ctx, appSecret(kind, host))
	if err != nil {
		return nil, err // e.g. no RBAC: not cached, tried again
	}
	var app *forge.App
	if data != nil {
		if kind == forge.GitLab {
			data["host"] = []byte(host) // the Secret's name says which
		}
		if app, err = Forges.App(kind, data); err != nil {
			err = fmt.Errorf("the Secret %s is unusable: %w", appSecret(kind, host), err)
		}
	}
	was := slot.app
	if app != nil && was != nil && app.Same(was) {
		app = was // keeps its caches, and that it needs attention
	}
	slot.app, slot.err, slot.at = app, err, time.Now()
	if app != nil && was != nil && !app.Is(was) {
		slog.Info("forge app replaced by hand", "forge", kind, "host", app.Host, "was", was.Name(), "now", app.Name())
		if err := s.endConnections(ctx, was); err != nil {
			slog.Error("end connections to the replaced app", "forge", kind, "err", err)
		}
	}
	return app, err
}

// appFor is the team's app if it serves host.
func (s *Service) appFor(ctx context.Context, host string) *forge.App {
	kind := Forges.Known()[host]
	if kind == "" {
		return nil
	}
	a, err := s.app(ctx, kind, host)
	if err != nil {
		slog.Error("forge app", "host", host, "err", err)
	}
	if a == nil || a.Host != host {
		return nil
	}
	return a
}

// lastChange is the latest change to the app that serves host, nil if none.
func (s *Service) lastChange(ctx context.Context, kind, host string) (*store.ForgeAppChange, error) {
	all, err := s.store.ForgeAppChanges(ctx)
	for _, c := range all {
		if c.Forge == kind && (kind == forge.GitHub || c.Host == host) {
			return &c, err
		}
	}
	return nil, err
}

// madeHere says whether the change c set up a from Settings: otherwise a was
// made by hand (Helm, GitOps).
func madeHere(c *store.ForgeAppChange, a *forge.App) bool {
	return c != nil && c.Action != "removed" && c.Host == a.Host && (c.AppID == a.ID || c.AppID == "")
}

// replaceable is the app on host a new one would replace (nil: none), or why
// it can't be: one made by hand is changed where it was made, and replacing
// needs asking for (replace).
func (s *Service) replaceable(ctx context.Context, kind, host string, replace bool) (*forge.App, error) {
	a, err := s.app(ctx, kind, host)
	what := "GitLab application for " + host
	if kind == forge.GitHub {
		what = "GitHub App"
		if a != nil {
			what += " " + a.Slug
		}
	}
	if a == nil && err != nil {
		return nil, refuse("Banda can't use the " + what + " it has (" + err.Error() + "): remove it before setting up another")
	}
	if a == nil {
		return nil, nil
	}
	last, err := s.lastChange(ctx, kind, host)
	if err != nil {
		return nil, err
	}
	if !madeHere(last, a) {
		return nil, refuse(fmt.Sprintf("the %s comes from the deployment (the Secret %s, by Helm or GitOps): change it there", what, appSecret(kind, host)))
	}
	if !replace {
		return nil, refuse("the team already has the " + what + ": replacing it ends everyone's connection, so it has to be asked for")
	}
	return a, nil
}

var errAppChanged = errors.New("the team's app changed meanwhile")

// setApp puts a new app (nil: none), whose Secret holds data, in the place of
// was, unless that isn't the team's any more. Connections to was end first,
// while its credentials still work: their tokens are that app's. A renewed
// secret of the same app keeps them.
func (s *Service) setApp(ctx context.Context, kind, host string, was, a *forge.App, data map[string][]byte, c store.ForgeAppChange) error {
	ctx, cancel := finish(ctx)
	defer cancel()
	slot := s.forges.slot(kind, host)
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if slot.app != was {
		return errAppChanged
	}
	c.Forge, c.Host, c.By, c.Action = kind, host, user(ctx), "created"
	if was != nil {
		last, err := s.lastChange(ctx, kind, host)
		if err != nil {
			return err
		}
		if madeHere(last, was) {
			c.WasOwner = last.Owner
		}
		c.Action, c.WasName = "replaced", was.Name()
		if a == nil || !a.Is(was) {
			if err := s.endConnections(ctx, was); err != nil {
				return err
			}
		}
	}
	var err error
	if a == nil {
		c.Action = "removed"
		err = s.sandboxes.DeleteSecret(ctx, appSecret(kind, host))
	} else {
		c.AppID, c.Name = a.ID, a.Name()
		err = s.sandboxes.PutSecret(ctx, appSecret(kind, host), kind+"-app", data)
	}
	if err != nil {
		return err
	}
	slot.app, slot.err, slot.at = a, nil, time.Now()
	slog.Info("forge app "+c.Action, "by", c.By, "forge", kind, "host", host, "app", c.Name, "was", c.WasName)
	return s.store.AddForgeAppChange(ctx, c)
}

func (s *Service) removeApp(ctx context.Context, kind, host string) error {
	a, _ := s.app(ctx, kind, host) // an unusable one can be removed too
	if a != nil {
		host = a.Host
	}
	return s.setApp(ctx, kind, host, a, nil, nil, store.ForgeAppChange{})
}

// knownHost checks a host the browser names.
func knownHost(kind, host string) (string, error) {
	hosts := Forges.HostsOf(kind)
	host = strings.ToLower(cmp.Or(strings.TrimSpace(host), hosts[0]))
	if !slices.Contains(hosts, host) {
		return "", connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("%s isn't a %s host Banda knows: name it in FORGE_HOSTS as %s=%s", host, forge.Name(kind), host, kind))
	}
	return host, nil
}

// SetGitLabApp keeps the application's ID and secret once GitLab accepts them.
func (s *Service) SetGitLabApp(ctx context.Context, req *bandav1.SetGitLabAppRequest) (*emptypb.Empty, error) {
	host, err := knownHost(forge.GitLab, req.Host)
	if err != nil {
		return nil, err
	}
	id, secret := strings.TrimSpace(req.ApplicationId), strings.TrimSpace(req.Secret)
	if id == "" || secret == "" || len(id) > 256 || len(secret) > 256 || strings.ContainsAny(id+secret, " \t\r\n") {
		return nil, connect.NewError(connect.CodeInvalidArgument, "paste the Application ID and the Secret from the application's page on GitLab")
	}
	data := map[string][]byte{"host": []byte(host), "application-id": []byte(id), "secret": []byte(secret)}
	a, err := Forges.App(forge.GitLab, data)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err.Error())
	}
	was, err := s.replaceable(ctx, forge.GitLab, host, req.Replace)
	if err != nil {
		return nil, err
	}
	if err := a.Verify(ctx); err != nil {
		return nil, forgeError(err)
	}
	return &emptypb.Empty{}, s.setApp(ctx, forge.GitLab, host, was, a, data, store.ForgeAppChange{})
}

var orgName = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`)

// GitHubAppManifest starts creating the team's GitHub App: the browser posts
// the manifest to GitHub, whose answer returns to /github/app with a state
// bound to the caller, naming the owner asked for and the app it replaces.
func (s *Service) GitHubAppManifest(ctx context.Context, req *bandav1.GitHubAppManifestRequest) (*bandav1.GitHubAppManifestResponse, error) {
	host, err := knownHost(forge.GitHub, req.Host)
	if err != nil {
		return nil, err
	}
	org := strings.TrimSpace(req.Organization)
	if org != "" && !orgName.MatchString(org) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "that isn't a GitHub organization name")
	}
	was, err := s.replaceable(ctx, forge.GitHub, host, req.Replace)
	if err != nil {
		return nil, err
	}
	replaces := ""
	if was != nil {
		replaces = was.ID
	}
	s.forges.mu.Lock()
	delete(s.forges.refusals, user(ctx))
	s.forges.mu.Unlock()
	state := s.forges.state(30*time.Minute, "app", user(ctx), host, org, replaces)
	name := "Banda"
	if u, err := url.Parse(s.PublicURL); err == nil && u.Host != "" {
		name = "Banda (" + u.Host + ")"
	}
	if len(name) > 34 { // GitHub's limit; editable there anyway
		name = name[:33] + ")"
	}
	return &bandav1.GitHubAppManifestResponse{Url: Forges.NewAppURL(host, org, state), Manifest: forge.Manifest(name, s.PublicURL)}, nil
}

// createApp turns GitHub's code into the app's Secret, if the app is what
// Banda asked for and the app it replaces ("": none) is still the team's. It
// answers the outcome Settings shows: created, refused (the app differs:
// Settings says how and where to delete it), changed (the team's app changed
// meanwhile) or failed.
func (s *Service) createApp(ctx context.Context, host, org, replaces, code string) (string, error) {
	was, err := s.app(ctx, forge.GitHub, host)
	if was == nil && err != nil {
		return "failed", err
	}
	if was, err = s.replaceable(ctx, forge.GitHub, host, replaces != ""); err != nil || was != nil && was.ID != replaces || was == nil && replaces != "" {
		return "changed", cmp.Or(err, errAppChanged)
	}
	n, err := Forges.ConvertManifest(ctx, host, code)
	if err != nil {
		return "failed", err
	}
	a, err := Forges.App(forge.GitHub, n.Data)
	if err != nil {
		return "failed", err
	}
	why, err := a.Differs(ctx, n, s.PublicURL, org)
	if err != nil {
		return "failed", err
	}
	if why != "" {
		s.forges.mu.Lock()
		s.forges.refusals[user(ctx)] = refusal{&bandav1.GitHubAppRefusal{Reason: why, DeleteUrl: a.SettingsURL(n.Owner, n.Personal), Slug: a.Slug}, time.Now()}
		s.forges.mu.Unlock()
		return "refused", fmt.Errorf("the app %s isn't what Banda asked for: %s", a.Slug, why)
	}
	err = s.setApp(ctx, forge.GitHub, host, was, a, n.Data, store.ForgeAppChange{Owner: n.Owner, Personal: n.Personal})
	if errors.Is(err, errAppChanged) {
		return "changed", err
	}
	if err != nil {
		return "failed", err
	}
	return "created", nil
}

func (s *Service) ListGitHubInstallations(ctx context.Context, req *bandav1.ListGitHubInstallationsRequest) (*bandav1.ListGitHubInstallationsResponse, error) {
	a, err := s.app(ctx, forge.GitHub, "")
	if a == nil {
		return &bandav1.ListGitHubInstallationsResponse{}, err
	}
	installations, err := a.Installations(ctx, req.Fresh)
	if err != nil {
		return nil, forgeError(err)
	}
	// Asked here too, where Settings asks GitHub anyway: a transfer to an organization shows.
	if owner, personal, err := a.Owner(ctx); err != nil {
		slog.Warn("github app owner", "err", err)
	} else if err := s.store.GitHubAppOwner(ctx, a.ID, owner, personal); err != nil {
		return nil, err
	}
	return &bandav1.ListGitHubInstallationsResponse{Installations: installations}, nil
}

func (s *Service) RemoveGitHubApp(ctx context.Context, _ *emptypb.Empty) (*emptypb.Empty, error) {
	return &emptypb.Empty{}, s.removeApp(ctx, forge.GitHub, "github.com")
}

func (s *Service) RemoveGitLabApp(ctx context.Context, req *bandav1.RemoveGitLabAppRequest) (*emptypb.Empty, error) {
	host, err := knownHost(forge.GitLab, req.Host)
	if err != nil {
		return nil, err
	}
	return &emptypb.Empty{}, s.removeApp(ctx, forge.GitLab, host)
}

func protoConnection(c *store.ForgeConnection) *bandav1.ForgeConnection {
	if c == nil {
		return nil
	}
	return &bandav1.ForgeConnection{Host: c.Host, Forge: c.Forge, Login: c.Login, AvatarUrl: c.AvatarURL, ConnectedAt: timestamppb.New(c.ConnectedAt), Broken: c.Broken}
}

func (s *Service) GetGitHub(ctx context.Context, _ *emptypb.Empty) (*bandav1.GetGitHubResponse, error) {
	res := &bandav1.GetGitHubResponse{Hosts: Forges.HostsOf(forge.GitHub)}
	s.forges.mu.Lock()
	if r, ok := s.forges.refusals[user(ctx)]; ok && time.Since(r.at) < time.Hour {
		res.Refusal = r.r
	}
	s.forges.mu.Unlock()
	c, err := s.lastChange(ctx, forge.GitHub, "")
	if err != nil {
		return nil, err
	}
	if c != nil {
		res.LastChange = &bandav1.GitHubAppChange{Action: c.Action, By: c.By, At: timestamppb.New(c.At), Host: c.Host, Slug: c.Name, Owner: c.Owner,
			WasSlug: c.WasName, WasOwner: c.WasOwner}
	}
	legacy, err := s.legacyToken(ctx, user(ctx), forge.GitHub)
	if err != nil {
		return nil, err
	}
	res.LegacyToken = legacy.Value != ""
	a, appErr := s.app(ctx, forge.GitHub, "")
	if a == nil {
		if appErr != nil {
			res.App = &bandav1.GitHubApp{Error: appErr.Error()}
		}
		return res, nil
	}
	res.App = &bandav1.GitHubApp{Host: a.Host, Slug: a.Slug, Url: a.URL(), InstallUrl: a.InstallURL()}
	if madeHere(c, a) {
		res.App.CreatedBy, res.App.CreatedAt, res.App.Owner, res.App.Personal = c.By, timestamppb.New(c.At), c.Owner, c.Personal
	}
	conn, err := s.store.ForgeConnection(ctx, user(ctx), a.Host)
	res.Connection = protoConnection(conn)
	return res, err
}

func (s *Service) GetGitLab(ctx context.Context, _ *emptypb.Empty) (*bandav1.GetGitLabResponse, error) {
	res := &bandav1.GetGitLabResponse{RedirectUri: s.PublicURL + "/gitlab/callback", Scopes: []string{"api", "write_repository"}}
	legacy, err := s.legacyToken(ctx, user(ctx), forge.GitLab)
	if err != nil {
		return nil, err
	}
	res.LegacyToken = legacy.Value != ""
	for _, host := range Forges.HostsOf(forge.GitLab) {
		h := &bandav1.GitLabHost{Host: host, GroupAppsUrl: Forges.Base(host) + "/groups/{group}/-/settings/applications"}
		if host != "gitlab.com" {
			h.AdminAppsUrl = Forges.Base(host) + "/admin/applications"
		}
		res.Hosts = append(res.Hosts, h)
		c, err := s.lastChange(ctx, forge.GitLab, host)
		if err != nil {
			return nil, err
		}
		if c != nil {
			h.LastChange = &bandav1.GitLabAppChange{Action: c.Action, By: c.By, At: timestamppb.New(c.At), ApplicationId: c.Name, WasApplicationId: c.WasName}
		}
		a, appErr := s.app(ctx, forge.GitLab, host)
		if a == nil {
			if appErr != nil {
				h.App = &bandav1.GitLabApp{Error: appErr.Error()}
			}
			continue
		}
		h.App = &bandav1.GitLabApp{ApplicationId: a.ID, NeedsAttention: a.Misconfigured()}
		if madeHere(c, a) {
			h.App.CreatedBy, h.App.CreatedAt = c.By, timestamppb.New(c.At)
		}
		conn, err := s.store.ForgeConnection(ctx, user(ctx), host)
		if err != nil {
			return nil, err
		}
		h.Connection = protoConnection(conn)
	}
	return res, nil
}
