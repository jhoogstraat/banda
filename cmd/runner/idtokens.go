package main

import (
	"encoding/base64"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// idTokens keeps the thread's workload identity tokens in dir, a file per
// audience, in memory (the pod's id-tokens volume). The API sends new ones
// before they run out. Their values are redacted like secrets.
type idTokens struct {
	dir   string
	mu    sync.Mutex
	known map[string]time.Time // token -> expiry, for redact
}

var ids = &idTokens{dir: os.Getenv("BANDA_ID_TOKEN_DIR"), known: map[string]time.Time{}}

// write makes files, by name, the tokens in dir, each replaced atomically.
func (it *idTokens) write(files map[string]string) {
	tmp := filepath.Join(it.dir, ".tmp")
	for name, token := range files {
		it.remember(token)
		err := os.WriteFile(tmp, []byte(token), 0o600)
		if err == nil {
			err = os.Rename(tmp, filepath.Join(it.dir, name))
		}
		if err != nil {
			log.Print("identity token ", name, ": ", err)
		}
	}
	entries, _ := os.ReadDir(it.dir)
	for _, e := range entries {
		if _, ok := files[e.Name()]; !ok {
			os.Remove(filepath.Join(it.dir, e.Name()))
		}
	}
}

// scan remembers the tokens in dir and removes those expired at now: a
// restarted container finds its last ones there, also while the API is away.
func (it *idTokens) scan(now time.Time) {
	entries, _ := os.ReadDir(it.dir)
	for _, e := range entries {
		p := filepath.Join(it.dir, e.Name())
		b, _ := os.ReadFile(p)
		if jwtExpiry(string(b)).After(now) {
			it.remember(string(b))
		} else {
			os.Remove(p)
		}
	}
}

func (it *idTokens) remember(token string) {
	it.mu.Lock()
	defer it.mu.Unlock()
	it.known[token] = jwtExpiry(token)
}

// values are the tokens not yet expired; expired ones are forgotten.
func (it *idTokens) values() []string {
	it.mu.Lock()
	defer it.mu.Unlock()
	var out []string
	for t, exp := range it.known {
		if time.Now().After(exp) {
			delete(it.known, t)
		} else {
			out = append(out, t)
		}
	}
	return out
}

// jwtExpiry reads a JWT's exp claim; zero if it has none.
func jwtExpiry(token string) time.Time {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return time.Time{}
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	var c struct{ Exp int64 }
	if err != nil || json.Unmarshal(payload, &c) != nil || c.Exp == 0 {
		return time.Time{}
	}
	return time.Unix(c.Exp, 0)
}
