package api

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// bring answers a TunnelOpen as the runner of thread does, with a connection to
// app, and returns the API's status.
func bring(t *testing.T, api, thread, token, id, app string) int {
	req, _ := http.NewRequest("GET", api+"?"+url.Values{"thread": {thread}, "id": {id}}.Encode(), nil)
	req.Header = http.Header{"Authorization": {"Bearer " + token}, "Connection": {"Upgrade"}, "Upgrade": {"tunnel"}}
	res, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		t.Error(err)
		return 0
	}
	if res.StatusCode != http.StatusSwitchingProtocols {
		res.Body.Close()
		return res.StatusCode
	}
	tcp, err := net.Dial("tcp", app)
	if err != nil {
		t.Error(err)
		return 0
	}
	pod := res.Body.(io.ReadWriteCloser)
	go func() { io.Copy(tcp, pod); tcp.Close() }()
	go func() { io.Copy(pod, tcp); pod.Close() }()
	return res.StatusCode
}

// A connection into a pod is taken once, from the runner that was asked for
// it, and ends with that runner's: no other thread's pod can answer a preview.
func TestTunnelIsItsRunners(t *testing.T) {
	s := testService(t, nil)
	r := running(t, s, store.Thread{ID: "t", State: thread.State{Status: thread.AwaitingInput}})
	running(t, s, store.Thread{ID: "other", State: thread.State{Status: thread.AwaitingInput}})
	api := httptest.NewServer(http.HandlerFunc(s.TunnelHandler))
	defer api.Close()
	echo, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		t.Fatal(err)
	}
	defer echo.Close()
	go func() {
		for c, err := echo.Accept(); err == nil; c, err = echo.Accept() {
			go io.Copy(c, c)
		}
	}()
	for len(r.out) > 0 {
		<-r.out // the agent's settings
	}

	dialed := make(chan net.Conn, 1)
	go func() {
		c, err := s.dialPreview(t.Context(), "tcp", "t:5173")
		if err != nil {
			t.Error(err)
		}
		dialed <- c
	}()
	open := (<-r.out).GetTunnelOpen()
	if open.GetPort() != 5173 {
		t.Fatalf("the runner was asked for %v", open)
	}
	for _, c := range []struct {
		thread, token string
		want          int
	}{
		{"other", "token-other", http.StatusNotFound},
		{"t", "token-other", http.StatusUnauthorized},
		{"t", "token-t", http.StatusSwitchingProtocols},
		{"t", "token-t", http.StatusNotFound},
	} {
		if got := bring(t, api.URL, c.thread, c.token, open.Id, echo.Addr().String()); got != c.want {
			t.Errorf("thread %s with %s: %d, want %d", c.thread, c.token, got, c.want)
		}
	}
	c := <-dialed
	c.SetDeadline(time.Now().Add(10 * time.Second))
	want := bytes.Repeat([]byte("0123456789abcdef"), 1<<16)
	go c.Write(want)
	got := make([]byte, len(want))
	if _, err := io.ReadFull(c, got); err != nil || !bytes.Equal(got, want) {
		t.Errorf("1 MiB came back as %d bytes: %v", len(got), err)
	}
	r.close()
	if _, err := c.Read(got); !errors.Is(err, net.ErrClosed) {
		t.Errorf("after its runner went: %v", err)
	}
}

// TestPreviewProxy runs the preview origin against an app behind a fake runner.
func TestPreviewProxy(t *testing.T) {
	app := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ws": // echo one line after the upgrade, like an HMR socket
			w.Header().Set("Upgrade", "websocket")
			w.Header().Set("Connection", "Upgrade")
			w.WriteHeader(http.StatusSwitchingProtocols)
			c, rw, _ := http.NewResponseController(w).Hijack()
			defer c.Close()
			line, _ := rw.ReadString('\n')
			rw.WriteString("echo " + line)
			rw.Flush()
		case "/login":
			http.Redirect(w, r, "http://"+r.Host+"/home", http.StatusFound)
		default:
			http.SetCookie(w, &http.Cookie{Name: "banda_session", Value: "evil"})
			http.SetCookie(w, &http.Cookie{Name: "__Host-banda_session", Value: "evil", Path: "/", Secure: true})
			http.SetCookie(w, &http.Cookie{Name: "app", Value: "1"})
			io.WriteString(w, r.Host+" "+r.Header.Get("Cookie")+" "+r.Header.Get("Origin"))
		}
	}))
	defer app.Close()
	_, port, _ := net.SplitHostPort(app.Listener.Addr().String())

	s := testService(t, nil)
	r := running(t, s, store.Thread{ID: "th", State: thread.State{Status: thread.AwaitingInput}})
	api := httptest.NewServer(http.HandlerFunc(s.TunnelHandler))
	defer api.Close()
	go func() {
		for {
			select {
			case <-r.ctx.Done():
				return
			case msg := <-r.out:
				if open := msg.GetTunnelOpen(); open != nil {
					go bring(t, api.URL, "th", "token-th", open.Id, app.Listener.Addr().String())
				}
			}
		}
	}()
	preview := httptest.NewServer(s.PreviewHandler())
	defer preview.Close()

	get := func(path string, cookie string, header ...string) (*http.Response, string) {
		req, _ := http.NewRequest("GET", preview.URL+path, nil)
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		for i := 0; i+1 < len(header); i += 2 {
			req.Header.Set(header[i], header[i+1])
		}
		res, err := http.DefaultTransport.RoundTrip(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res, string(b)
	}

	if res, _ := get("/", ""); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("without the cookie: %d", res.StatusCode)
	}
	open := "/__banda/open?" + url.Values{"token": {s.previewKey.sign("th|"+port, time.Now().Add(time.Minute))}, "path": {"/x"}}.Encode()
	res, _ := get(open, "")
	cookie := res.Header.Get("Set-Cookie")
	if res.StatusCode != http.StatusFound || res.Header.Get("Location") != "/x" || !strings.HasPrefix(cookie, previewCookie+"=") {
		t.Fatalf("open: %d %q %q", res.StatusCode, res.Header.Get("Location"), cookie)
	}
	cookie, _, _ = strings.Cut(cookie, ";")

	res, body := get("/assets/app.js", cookie+"; banda_session=secret; __Host-banda_session=secret; app=1", "Origin", preview.URL)
	if want := "localhost:" + port + " app=1 http://localhost:" + port; body != want {
		t.Errorf("app saw %q, want %q: Banda's cookies stripped, Host and Origin local", body, want)
	}
	if c := res.Header.Values("Set-Cookie"); len(c) != 1 || !strings.HasPrefix(c[0], "app=") {
		t.Errorf("Set-Cookie %q: the app must not set banda_ cookies", c)
	}
	if res, _ := get("/login", cookie); res.Header.Get("Location") != "/home" {
		t.Errorf("redirect to %q, want it relative", res.Header.Get("Location"))
	}

	c, err := net.Dial("tcp", preview.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	io.WriteString(c, "GET /ws HTTP/1.1\r\nHost: x\r\nCookie: "+cookie+"\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
	br := bufio.NewReader(c)
	ws, err := http.ReadResponse(br, nil)
	if err != nil || ws.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("upgrade: %v %v", ws, err)
	}
	io.WriteString(c, "hi\n")
	if line, _ := br.ReadString('\n'); line != "echo hi\n" {
		t.Errorf("upgraded connection got %q", line)
	}

	s.detach("th", r)
	if res, _ := get("/", cookie); res.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("without a runner: %d", res.StatusCode)
	}
}
