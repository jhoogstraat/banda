// Command api is the Banda control plane: the Connect API for the web client
// and the runners, plus the static web build when WEB_DIR is set.
package main

import (
	"cmp"
	"context"
	"fmt"
	"log"
	"mime"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/api"
	"github.com/jhoogstraat/banda/internal/forge"
	"github.com/jhoogstraat/banda/internal/identity"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
)

func main() {
	ctx, started := context.Background(), time.Now()
	st, err := store.Open(ctx, env("DATABASE_URL", "postgres://banda:banda@localhost:5432/banda"))
	check("open store", err)

	team := sandbox.TeamIdentity{RuleID: os.Getenv("CLAUDE_TEAM_RULE_ID"), OrganizationID: os.Getenv("CLAUDE_TEAM_ORGANIZATION_ID"),
		ServiceAccountID: os.Getenv("CLAUDE_TEAM_SERVICE_ACCOUNT_ID"), WorkspaceID: os.Getenv("CLAUDE_TEAM_WORKSPACE_ID")}
	cfg := sandbox.Config{
		Context:   os.Getenv("KUBE_CONTEXT"),
		Namespace: env("SANDBOX_NAMESPACE", "banda"),
		Image:     env("SANDBOX_IMAGE", "localhost/banda-sandbox:dev"),
		APIURL:    env("RUNNER_API_URL", "http://host.containers.internal:8787"),
		Sizes:     sandbox.DefaultSizes,
		Team:      team,
	}
	set("SANDBOX_CPU", &cfg.Sizes.CPU, sandbox.AtLeast("50m"))
	set("SANDBOX_MEMORY", &cfg.Sizes.Memory, sandbox.AtLeast("128Mi"))
	set("SANDBOX_SCRATCH", &cfg.Sizes.Scratch, sandbox.AtLeast("128Mi"))
	set("SANDBOX_HOME_SIZE", &cfg.Sizes.Home, sandbox.AtLeast("1Mi"))
	set("LOGIN_CPU", &cfg.Sizes.LoginCPU, sandbox.AtLeast("50m"))
	set("LOGIN_MEMORY", &cfg.Sizes.LoginMemory, sandbox.AtLeast("128Mi"))
	set("LOGIN_SCRATCH", &cfg.Sizes.LoginScratch, sandbox.AtLeast("128Mi"))
	set("CLAUDE_VOLUME_SIZE", &cfg.Sizes.ClaudeVolume, sandbox.AtLeast("1Mi"))
	set("CLAUDE_VOLUME_STORAGE_CLASS", &cfg.ClaudeVolumeClass, sandbox.ParseStorageClass)
	set("SANDBOX_NODE_SELECTOR", &cfg.NodeSelector, sandbox.ParseNodeSelector)
	sb, err := sandbox.New(cfg)
	check("sandbox client", err)
	var allow []netip.Prefix
	set("SANDBOX_EGRESS_ALLOW", &allow, sandbox.ParseCIDRs)
	check("SANDBOX_EGRESS_ALLOW", sb.AllowEgress(ctx, allow))

	svc := api.New(st, sb)
	svc.PublicURL = strings.TrimRight(env("PUBLIC_URL", "http://localhost:5173"), "/")
	svc.TeamIdentity = team.Set()
	svc.ExpoPush = os.Getenv("EXPO_PUSH") == "1"
	svc.Preview = api.PreviewConfig{Addr: env("PREVIEW_ADDR", ":8788"), URL: os.Getenv("PREVIEW_URL")}
	set("APP_REDIRECTS", &svc.AppRedirects, api.ParseAppRedirects)
	set("DELETE_SETTLED_AFTER", &svc.DeleteSettledAfter, time.ParseDuration)
	set("DELETE_IDLE_AFTER", &svc.DeleteIdleAfter, time.ParseDuration)
	set("LOGIN_IDLE_AFTER", &svc.LoginIdle, time.ParseDuration)
	set("OVERLAP_WINDOW", &svc.OverlapWindow, time.ParseDuration)
	set("START_DEADLINE", &svc.StartDeadline, longerThan(0))
	set("MAX_SUBTHREAD_DEPTH", &svc.MaxSubthreadDepth, strconv.Atoi)
	set("MAX_AGENT_THREADS", &svc.MaxAgentThreads, strconv.Atoi)
	set("WATCH_BUFFER", &svc.WatchBuffer, strconv.Atoi)
	idle, sweep, poll := 30*time.Minute, time.Minute, 30*time.Second
	set("IDLE_SUSPEND_AFTER", &idle, time.ParseDuration)
	set("IDLE_SWEEP_EVERY", &sweep, longerThan(0))
	set("PULL_REQUEST_POLL", &poll, time.ParseDuration)
	var hosts map[string]string
	set("FORGE_HOSTS", &hosts, forge.ParseHosts)

	// Tests only: a suspend held between the thread's status and its environment, how often server streams send a
	// keepalive and runners fetch identity tokens, a fake forge and push service, and forge app Secrets of their
	// own for APIs side by side in one namespace, with how often to read them.
	set("TEST_SUSPEND_PAUSE", &svc.SuspendPause, time.ParseDuration)
	if os.Getenv("TEST_PUSH_WAIT") != "" { // for a page in use, and before a retry (internal/api/push.go)
		var wait time.Duration
		set("TEST_PUSH_WAIT", &wait, time.ParseDuration)
		api.PushWait(wait)
	}
	set("TEST_KEEPALIVE_EVERY", &svc.Keepalive, longerThan(0))
	set("TEST_ID_TOKEN_REFRESH", &svc.IDTokenRefresh, longerThan(time.Second-1))
	check("tests only", testHooks(os.Getenv("TEST_FORGE_URL"), os.Getenv("TEST_GITHUB_APP_SECRET"), os.Getenv("TEST_GITLAB_APP_SECRET"), os.Getenv("TEST_PUSH_URL")))
	api.Forges = forge.Config{Hosts: hosts, TestURL: os.Getenv("TEST_FORGE_URL"), Refused: svc.TokenRefused}
	api.GitHubAppSecret = env("TEST_GITHUB_APP_SECRET", api.GitHubAppSecret)
	api.GitLabAppSecret = env("TEST_GITLAB_APP_SECRET", api.GitLabAppSecret)
	set("TEST_APP_SECRET_EVERY", &api.AppSecretEvery, longerThan(0))
	api.PushTestURL = strings.TrimRight(os.Getenv("TEST_PUSH_URL"), "/")

	keys, err := sb.Keys(ctx, "identity", identity.FirstKey)
	if err == nil {
		svc.Identity, err = identity.New(svc.PublicURL, keys)
	}
	check("workload identity keys (Secret banda-identity)", err)
	vapid, err := sb.Keys(ctx, "push", api.FirstVAPIDKey)
	if err == nil {
		svc.WebPush, err = api.NewVAPID(vapid, svc.PublicURL)
	}
	check("web push key (Secret banda-push)", err)

	mux := http.NewServeMux()
	svc.Browser = api.DevAuth
	if issuer := os.Getenv("OIDC_ISSUER"); issuer != "" {
		sso, err := api.NewOIDC(ctx, st, api.OIDCConfig{
			Issuer:        issuer,
			ClientID:      os.Getenv("OIDC_CLIENT_ID"),
			ClientSecret:  os.Getenv("OIDC_CLIENT_SECRET"),
			PublicURL:     svc.PublicURL,
			SessionSecret: os.Getenv("SESSION_SECRET"),
			DexURL:        os.Getenv("DEX_URL"),
			Provider:      os.Getenv("OIDC_PROVIDER_NAME"),
		})
		check("oidc", err)
		sso.Mount(mux)
		svc.Browser = sso.Session
	} else if os.Getenv("DEV_AUTH") != "1" {
		log.Fatal("set OIDC_ISSUER to enable sign-in, or DEV_AUTH=1 to trust the X-Banda-User header (local development only)")
	}
	server := connect.NewServer(svc.Auth, api.Errors(), svc.Keepalives)
	bandav1connect.RegisterThreadServiceHandler(server, svc)
	bandav1connect.RegisterRunnerServiceHandler(server, svc)
	bandav1connect.RegisterUserServiceHandler(server, svc)
	bandav1connect.RegisterSettingsServiceHandler(server, svc)
	connecthttp.Mount(mux, server)
	mux.HandleFunc("GET /runner/tunnel", svc.TunnelHandler)
	mux.Handle("POST /auth/app/token", svc.AppTokenHandler())
	mux.Handle("GET "+identity.DiscoveryPath, svc.Identity.Handler()) // public: secret managers and clouds verify tokens with it
	mux.Handle("GET "+identity.JWKSPath, svc.Identity.Handler())
	mux.Handle("/mcp", svc.MCPHandler())
	forges := svc.ForgeHandler()
	mux.Handle("/github/", forges)
	mux.Handle("/gitlab/", forges)
	mux.Handle("/files", svc.FilesHandler())
	mux.Handle("/files/", svc.FilesHandler())
	if dir := os.Getenv("WEB_DIR"); dir != "" {
		mux.Handle("/", spa(dir))
	}

	go svc.Sweep(ctx, idle, sweep)
	go svc.PollPullRequests(ctx, poll)
	check("web push", svc.StartPush(ctx))
	go serve("preview", svc.Preview.Addr, svc.PreviewHandler())
	if addr := os.Getenv("METRICS_ADDR"); addr != "" {
		metrics := http.NewServeMux()
		metrics.Handle("/metrics", svc.MetricsHandler(started))
		go serve("metrics", addr, metrics)
	}
	serve("api", env("ADDR", ":8787"), mux)
	os.Exit(1)
}

// serve logs why it can't: the port of the preview may be taken, and the rest still works.
func serve(name, addr string, h http.Handler) {
	p := new(http.Protocols)
	p.SetHTTP1(true)
	p.SetUnencryptedHTTP2(true) // runners use bidi streaming over h2c
	srv := &http.Server{Addr: addr, Handler: h, Protocols: p, ReadHeaderTimeout: 10 * time.Second}
	log.Printf("%s on %s", name, addr)
	log.Printf("%s stopped: %v", name, srv.ListenAndServe())
}

// spa serves the static web build, falling back to index.html for client
// routes, and in the encodings the build made of a file (.br, .gz).
func spa(dir string) http.Handler {
	isFile := func(name string) bool {
		fi, err := os.Stat(name)
		return err == nil && fi.Mode().IsRegular()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", api.FrameAncestors)
		path := filepath.Clean("/" + r.URL.Path)
		name := filepath.Join(dir, path)
		switch found, built := isFile(name), strings.HasPrefix(path, "/_app/"); {
		case found && strings.HasPrefix(path, "/_app/immutable/"): // named by their content
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		case !found && built: // of an earlier release: a page is no answer to a script's request
			http.NotFound(w, r)
			return
		case !found:
			name = filepath.Join(dir, "index.html")
			h.Set("Cache-Control", "no-cache") // else a browser may keep the page of an earlier release
		}
		h.Set("Vary", "Accept-Encoding")
		for _, enc := range [][2]string{{"br", ".br"}, {"gzip", ".gz"}} {
			if strings.Contains(r.Header.Get("Accept-Encoding"), enc[0]) && isFile(name+enc[1]) {
				h.Set("Content-Encoding", enc[0])
				h.Set("Content-Type", cmp.Or(mime.TypeByExtension(filepath.Ext(name)), "application/octet-stream"))
				name += enc[1]
				break
			}
		}
		http.ServeFile(w, r, name)
	})
}

func check(what string, err error) {
	if err != nil {
		log.Fatalf("%s: %v", what, err)
	}
}

func env(key, def string) string { return cmp.Or(os.Getenv(key), def) }

// set reads the setting key into dst, which keeps its value if the setting is empty.
func set[T any](key string, dst *T, parse func(string) (T, error)) {
	if s := os.Getenv(key); s != "" {
		v, err := parse(s)
		check(key, err)
		*dst = v
	}
}

func longerThan(min time.Duration) func(string) (time.Duration, error) {
	return func(s string) (time.Duration, error) {
		d, err := time.ParseDuration(s)
		if err == nil && d <= min {
			err = fmt.Errorf("%s is too short", s)
		}
		return d, err
	}
}

// testHooks refuses test settings that would hand credentials elsewhere if
// set in a deployment: the fake forge gets users' tokens and the app's JWTs,
// and the fake push service users' devices, so they must be on this machine, and the apps' Secrets must stay their own
// (no pod mounts banda-github-app* or banda-gitlab-app*, see the chart).
func testHooks(forgeURL, appSecret, gitlabSecret, pushURL string) error {
	for name, v := range map[string]string{"TEST_FORGE_URL": forgeURL, "TEST_PUSH_URL": pushURL} {
		if v == "" {
			continue
		}
		u, err := url.Parse(v)
		if err != nil || u.Scheme != "http" && u.Scheme != "https" || !slices.Contains([]string{"127.0.0.1", "::1", "localhost"}, u.Hostname()) {
			return fmt.Errorf("%s: %q isn't on this machine (127.0.0.1, ::1 or localhost): it is for tests only", name, v)
		}
	}
	if appSecret != "" && !strings.HasPrefix(appSecret, "banda-github-app") {
		return fmt.Errorf("TEST_GITHUB_APP_SECRET: %q doesn't start with banda-github-app: it is for tests only", appSecret)
	}
	if gitlabSecret != "" && !strings.HasPrefix(gitlabSecret, "banda-gitlab-app") {
		return fmt.Errorf("TEST_GITLAB_APP_SECRET: %q doesn't start with banda-gitlab-app: it is for tests only", gitlabSecret)
	}
	return nil
}
