package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// Banda's pages refuse frames: a previewed app is on the same site and would
// get a signed-in Banda to clickjack.
func TestSPANoFrames(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html>"), 0o644)
	for _, path := range []string{"/", "/t/abc"} {
		w := httptest.NewRecorder()
		spa(dir).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if got := w.Header().Get("Content-Security-Policy"); got != "frame-ancestors 'none'" {
			t.Errorf("%s: Content-Security-Policy = %q", path, got)
		}
	}
}

func TestSPAFiles(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "_app", "immutable"), 0o755)
	for name, content := range map[string]string{"index.html": "page", "_app/immutable/a.js": "script", "_app/immutable/a.js.br": "small", "_app/version.json": "{}"} {
		os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644)
	}
	for _, c := range []struct{ path, accept, body, encoding, cache string }{
		{"/t/abc", "br", "page", "", "no-cache"},
		{"/_app/immutable/a.js", "gzip, br", "small", "br", "public, max-age=31536000, immutable"},
		{"/_app/immutable/a.js", "gzip", "script", "", "public, max-age=31536000, immutable"},
		{"/_app/version.json", "", "{}", "", ""},
		{"/_app/immutable/gone.js", "", "404 page not found\n", "", ""},
	} {
		w, r := httptest.NewRecorder(), httptest.NewRequest("GET", c.path, nil)
		r.Header.Set("Accept-Encoding", c.accept)
		spa(dir).ServeHTTP(w, r)
		h := w.Header()
		if w.Body.String() != c.body || h.Get("Content-Encoding") != c.encoding || h.Get("Cache-Control") != c.cache {
			t.Errorf("%s for %q: %q %v", c.path, c.accept, w.Body, h)
		}
		if filepath.Ext(c.path) == ".js" && w.Code == 200 && h.Get("Content-Type") != "text/javascript; charset=utf-8" {
			t.Errorf("%s for %q: type %s", c.path, c.accept, h.Get("Content-Type"))
		}
	}
}

// Test settings that would send credentials elsewhere refuse to start.
func TestTestHooks(t *testing.T) {
	for _, ok := range [][3]string{{"", "", ""}, {"http://127.0.0.1:4321", "banda-github-app-abc", "banda-gitlab-app-abc-"}, {"http://localhost:1", "", ""}, {"http://[::1]:1/", "", ""}} {
		if err := testHooks(ok[0], ok[1], ok[2], ok[0]); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range [][3]string{{"https://forge.evil.example", "", ""}, {"http://127.0.0.1.evil.example", "", ""}, {"http://10.0.0.1:80", "", ""},
		{"file:///etc", "", ""}, {"", "banda-git", ""}, {"", "banda-env-team", ""}, {"", "", "banda-env-"}, {"", "", "banda-git"}} {
		if err := testHooks(bad[0], bad[1], bad[2], ""); err == nil {
			t.Errorf("%q: accepted", bad)
		}
	}
	for _, push := range []string{"https://fcm.googleapis.com", "http://10.0.0.1:80", "file:///etc"} {
		if err := testHooks("", "", "", push); err == nil {
			t.Errorf("TEST_PUSH_URL %q: accepted", push)
		}
	}
}
