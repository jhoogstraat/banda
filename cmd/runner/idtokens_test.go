package main

import (
	"encoding/base64"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// jwt is an unsigned token expiring at exp: the runner only reads exp.
func jwt(exp time.Time, tag string) string {
	enc := base64.RawURLEncoding.EncodeToString
	return enc([]byte(`{"alg":"RS256"}`)) + "." + enc(fmt.Appendf(nil, `{"exp":%d,"jti":%q}`, exp.Unix(), tag)) + ".c2ln"
}

func tokenFiles(t *testing.T, dir string) map[string]string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, e := range entries {
		b, _ := os.ReadFile(filepath.Join(dir, e.Name()))
		out[e.Name()] = string(b)
	}
	return out
}

// The API's tokens replace the files, removed audiences' files go, expired
// ones go when the runner starts, and current values are redacted.
func TestIdTokens(t *testing.T) {
	dir := t.TempDir()
	it := &idTokens{dir: dir, known: map[string]time.Time{}}
	soon := time.Now().Add(15 * time.Minute)
	first := map[string]string{"vault": jwt(soon, "vault"), "sts.amazonaws.com": jwt(soon, "sts")}
	it.write(first)
	if got := tokenFiles(t, dir); !maps.Equal(got, first) {
		t.Fatalf("files %v", got)
	}
	if got := redactWith(it, "vault says "+first["vault"]); strings.Contains(got, first["vault"]) {
		t.Errorf("not redacted: %s", got)
	}

	next := map[string]string{"vault": jwt(soon.Add(time.Minute), "vault")}
	it.write(next)
	if got := tokenFiles(t, dir); !maps.Equal(got, next) {
		t.Fatalf("after a refresh without sts: %v", got)
	}
	if v := it.values(); !slices.Contains(v, first["vault"]) || !slices.Contains(v, next["vault"]) {
		t.Error("an earlier token still valid is no longer redacted")
	}

	// A restarted container redacts what it finds, and removes what ran out meanwhile.
	fresh := &idTokens{dir: dir, known: map[string]time.Time{}}
	fresh.scan(time.Now())
	if !slices.Contains(fresh.values(), next["vault"]) {
		t.Error("a token found at start isn't redacted")
	}
	fresh.scan(soon.Add(2 * time.Minute))
	if got := tokenFiles(t, dir); len(got) != 0 {
		t.Fatalf("expired token kept: %v", got)
	}
	it.write(next)
	it.write(nil)
	if got := tokenFiles(t, dir); len(got) != 0 {
		t.Fatalf("no audiences left files: %v", got)
	}
}

func redactWith(it *idTokens, s string) string {
	old := ids
	ids = it
	defer func() { ids = old }()
	return clean(s)
}
