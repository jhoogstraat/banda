package api

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// The preview shows what listens on a port in a thread's environment, on its
// own origin so that apps keep their absolute paths (/assets/x.js) and can't
// script Banda. A cookie on that origin selects the thread and port; it is set
// by /__banda/open from a short-lived token that only PreviewOpen hands out,
// so viewers must be signed in to Banda. Requests travel to the pod over
// connections its runner makes (dialPreview); the API never dials a pod.
// ponytail: one cookie per browser, so two windows previewing different
// threads share the last one opened (their reload button reopens). Per-thread
// subdomains would lift that, but need wildcard DNS.

const (
	previewCookie  = "banda_preview"
	previewOpenTTL = time.Minute
	previewTTL     = 12 * time.Hour
	maxPreviewBody = 64 << 20
)

// FrameAncestors is the CSP that keeps Banda's pages out of frames. Previewed
// apps are on the same site, so in a frame of theirs Banda would be signed in
// and could be clickjacked (Approve, Trust, Allow always). web/vite.config.ts
// sends the same.
const FrameAncestors = "frame-ancestors 'none'"

// PreviewConfig is where the preview origin listens (Addr, e.g. ":8788") and
// where browsers reach it: URL, or else the host they use for Banda on Addr's port.
type PreviewConfig struct {
	Addr, URL string
}

func (s *Service) PreviewOpen(ctx context.Context, req *bandav1.PreviewOpenRequest) (*bandav1.PreviewOpenResponse, error) {
	if err := s.previewable(ctx, req.ThreadId); err != nil {
		return nil, err
	}
	if req.Port < 1024 || req.Port > 65535 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "port must be between 1024 and 65535")
	}
	q := url.Values{
		"token": {s.previewKey.sign(req.ThreadId+"|"+strconv.Itoa(int(req.Port)), time.Now().Add(previewOpenTTL))},
		"path":  {localPath(req.Path)},
	}
	return &bandav1.PreviewOpenResponse{Url: s.previewOrigin(ctx) + "/__banda/open?" + q.Encode()}, nil
}

func (s *Service) previewable(ctx context.Context, id string) error {
	_, err := s.store.Get(ctx, id) // also refuses a loginKey
	return err
}

// previewOrigin is Preview.URL, or else the caller's host on the preview port.
func (s *Service) previewOrigin(ctx context.Context) string {
	if s.Preview.URL != "" {
		return strings.TrimSuffix(s.Preview.URL, "/")
	}
	scheme, host := "http", "localhost"
	if info, ok := connect.CallInfoForServerContext(ctx); ok {
		if u, err := url.Parse(info.RequestHeader().Get("Origin")); err == nil && u.Hostname() != "" {
			scheme, host = u.Scheme, u.Hostname()
		}
	}
	_, port, _ := net.SplitHostPort(s.Preview.Addr)
	return scheme + "://" + net.JoinHostPort(host, port)
}

// PreviewHandler serves the preview origin.
func (s *Service) PreviewHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /__banda/open", s.openPreview)
	mux.HandleFunc("/", s.proxyPreview)
	return mux
}

func (s *Service) openPreview(w http.ResponseWriter, r *http.Request) {
	target, ok := s.previewKey.verify(r.URL.Query().Get("token"), time.Now())
	if !ok {
		previewPage(w, http.StatusUnauthorized, "This preview link has expired. Reopen it from the thread in Banda.")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: previewCookie, Value: s.previewKey.sign(target, time.Now().Add(previewTTL)), Path: "/",
		MaxAge: int(previewTTL.Seconds()), HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: strings.HasPrefix(s.Preview.URL, "https://")})
	http.Redirect(w, r, localPath(r.URL.Query().Get("path")), http.StatusFound)
}

func (s *Service) proxyPreview(w http.ResponseWriter, r *http.Request) {
	var target string
	if c, err := r.Cookie(previewCookie); err == nil {
		target, _ = s.previewKey.verify(c.Value, time.Now())
	}
	id, port, ok := strings.Cut(target, "|")
	if !ok {
		previewPage(w, http.StatusUnauthorized, "Open this preview from its thread in Banda.")
		return
	}
	if s.connected(id) == nil { // never wakes the environment
		previewPage(w, http.StatusServiceUnavailable, "The environment is not running. Open the thread in Banda to wake it.")
		return
	}
	local := "localhost:" + port // what dev servers expect, e.g. Vite's allowed hosts
	origin := "http://" + r.Host
	if r.TLS != nil || strings.HasPrefix(s.Preview.URL, "https://") {
		origin = "https://" + r.Host
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxPreviewBody)
	proxy := &httputil.ReverseProxy{
		Transport: s.previewProxy,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetXForwarded()
			pr.Out.URL.Scheme, pr.Out.URL.Host, pr.Out.Host = "http", net.JoinHostPort(id, port), local
			pr.Out.Header.Del("Cookie") // Banda's session cookie must not reach the sandbox
			for _, c := range pr.In.Cookies() {
				if !bandaCookie(c.Name) {
					pr.Out.Header.Add("Cookie", c.String())
				}
			}
			if pr.Out.Header.Get("Origin") == origin { // CSRF checks compare it with Host
				pr.Out.Header.Set("Origin", "http://"+local)
			}
		},
		ModifyResponse: func(res *http.Response) error {
			cookies := res.Header.Values("Set-Cookie")
			res.Header.Del("Set-Cookie")
			for _, c := range cookies {
				if !bandaCookie(strings.TrimSpace(c)) {
					res.Header.Add("Set-Cookie", c)
				}
			}
			if loc, err := url.Parse(res.Header.Get("Location")); err == nil && loc.Host == local {
				res.Header.Set("Location", loc.RequestURI())
			}
			res.Header.Del("X-Frame-Options") // Banda frames it
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if r.Context().Err() == nil {
				slog.Debug("preview", "thread", id, "port", port, "err", err)
			}
			previewPage(w, http.StatusBadGateway, fmt.Sprintf("Port %s did not answer: %v", port, err))
		},
	}
	proxy.ServeHTTP(w, r)
}

// bandaCookie tells Banda's own cookies (or a Set-Cookie line of one), which
// never pass the preview proxy.
func bandaCookie(name string) bool {
	return strings.HasPrefix(strings.TrimPrefix(name, "__Host-"), "banda_")
}

// dialPreview connects to "<thread>:<port>", a port in the thread's pod: its
// runner is asked to, and brings the connection to TunnelHandler.
func (s *Service) dialPreview(ctx context.Context, _, addr string) (net.Conn, error) {
	id, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	r := s.connected(id)
	if r == nil {
		return nil, errNotRunning
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	p, _ := strconv.Atoi(port)
	open := &bandav1.TunnelOpen{Id: rand.Text(), Port: uint32(p)}
	d := dial{ctx.Done(), make(chan net.Conn), make(chan error)}
	r.dials.Store(open.Id, d)
	defer r.dials.Delete(open.Id)
	if !r.send(command(open)) {
		return nil, errNotRunning
	}
	select {
	case c := <-d.conn:
		return &tunnel{c, context.AfterFunc(r.ctx, func() { c.Close() })}, nil
	case err := <-d.failed:
		return nil, err
	case <-r.ctx.Done():
		return nil, errNotRunning
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// dial is a dialPreview waiting for the runner; over is closed when it stops waiting.
type dial struct {
	over   <-chan struct{}
	conn   chan net.Conn
	failed chan error
}

// tunnel is a connection into the pod, which ends with its runner's.
type tunnel struct {
	net.Conn
	forget func() bool
}

func (t *tunnel) Close() error {
	t.forget()
	return t.Conn.Close()
}

// TunnelHandler takes the connection a runner brings for a TunnelOpen, or the
// reason it has none. An id is good once, and only for the thread it was made for.
func (s *Service) TunnelHandler(w http.ResponseWriter, req *http.Request) {
	q := req.URL.Query()
	runnerToken, _ := strings.CutPrefix(req.Header.Get("Authorization"), "Bearer ")
	if _, err := s.runnerThread(req.Context(), q.Get("thread"), runnerToken); err != nil {
		http.Error(w, "unknown thread or bad token", http.StatusUnauthorized)
		return
	}
	var d dial
	if r := s.connected(q.Get("thread")); r != nil {
		waiting, _ := r.dials.LoadAndDelete(q.Get("id"))
		d, _ = waiting.(dial)
	}
	if d.over == nil {
		http.Error(w, "nobody waits for this connection", http.StatusNotFound)
		return
	}
	if why := q.Get("error"); why != "" {
		select {
		case d.failed <- errors.New(why):
		case <-d.over:
		}
		return
	}
	c, _, err := http.NewResponseController(w).Hijack()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	io.WriteString(c, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tunnel\r\n\r\n")
	select {
	case d.conn <- c:
	case <-d.over:
		c.Close()
	}
}

// previewPage is the preview origin's own answer, shown inside the frame.
func previewPage(w http.ResponseWriter, code int, text string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	fmt.Fprintf(w, `<!doctype html><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Banda preview</title>`+
		`<p style="font:14px system-ui;margin:3rem auto;padding:0 1rem;max-width:28rem;text-align:center;opacity:.7">%s</p>`, html.EscapeString(text))
}
