package api

import (
	"context"
	"encoding/base64"
	"strings"
	"sync"
	"testing"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/identity"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

func TestAudienceFile(t *testing.T) {
	for in, want := range map[string]string{
		"sts.amazonaws.com": "sts.amazonaws.com", "vault": "vault", "https://vault.example.com": "vault.example.com",
		"api://AzureADTokenExchange": "AzureADTokenExchange", "a/b:c": "a_b_c", "..": "_..", ".hidden": "_.hidden",
		"https://": "_", "//iam.googleapis.com/projects/1/x": "__iam.googleapis.com_projects_1_x", "ü": "_",
	} {
		if got := audienceFile(in); got != want {
			t.Errorf("audienceFile(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRepoClaim(t *testing.T) {
	for in, want := range map[string]string{
		"https://github.com/Acme/api.git": "github.com/Acme/api", "https://GitHub.com/acme/api/": "github.com/acme/api",
		"git@github.com:acme/api.git": "github.com/acme/api", "ssh://git@gitlab.example:2222/g/s/r.git": "gitlab.example:2222/g/s/r",
		"https://github.com:443/acme/api": "github.com/acme/api", "ssh://git@github.com:22/acme/api": "github.com/acme/api",
		"git://e2e-git/plain.git": "e2e-git/plain", "": "",
		// local repositories name nobody's: no host to bind
		"file:///opt/e2e/plain.git": "", "file:///github.com/acme/api": "", "/github.com/acme/api": "",
		// nothing a policy or a recipe could misread
		"https://github.com/acme/api$(id)": "", "https://github.com/acme/a'pi": "", "https://github.com/acme/../x": "",
		"https://github.com/acme/%2e%2e/x": "", "https://github.com/acme//x": "", "https://github.com/acme/a%20b": "",
		"git@github.com:acme/a\"b": "",
	} {
		if got := repoClaim(in); got != want {
			t.Errorf("repoClaim(%q) = %q, want %q", in, got, want)
		}
	}
}

// Only an email the IdP vouched for, of one user, names a token's subject.
func TestIdentityRefusal(t *testing.T) {
	for _, c := range []struct {
		email            string
		verified, shared bool
		refused          string
	}{
		{"ana@acme.io", true, false, ""},
		{"", true, false, "signed in without one"},
		{"ana@acme.io", false, false, "hasn't verified"},
		{"ana@acme.io", true, true, "another Banda user"},
	} {
		if got := identityRefusal(c.email, c.verified, c.shared); c.refused == "" && got != "" || !strings.Contains(got, c.refused) {
			t.Errorf("identityRefusal(%+v) = %q", c, got)
		}
	}
}

// While a handoff is accepted, the old owner's pod asks as fast as it can: no
// token it gets names the new owner, and then it gets none.
func TestOldPodGetsNoTokensOfTheNewOwner(t *testing.T) {
	s := testService(t, nil)
	keys, err := identity.FirstKey()
	if err != nil {
		t.Fatal(err)
	}
	if s.Identity, err = identity.New("https://banda.example", keys); err != nil {
		t.Fatal(err)
	}
	for _, u := range []string{"alice", "bob"} {
		if err := s.store.UpsertUser(t.Context(), store.User{ID: u, Email: u + "@acme.io", EmailVerified: true}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.store.AddAudience(t.Context(), "vault", "alice"); err != nil {
		t.Fatal(err)
	}
	r := running(t, s, store.Thread{ID: "t", State: thread.State{Status: thread.AwaitingInput, HandoffTo: "bob"}})

	var pods, asking sync.WaitGroup
	asking.Add(8)
	for range 8 {
		pods.Go(func() {
			for n := 0; ; n++ {
				files, _, err := s.idTokens(t.Context(), "t", "token-t")
				if err != nil {
					if err != errBadToken {
						t.Error(err)
					}
					return
				}
				payload, _ := base64.RawURLEncoding.DecodeString(strings.Split(files["vault"], ".")[1])
				if !strings.Contains(string(payload), `"sub":"user:alice@acme.io"`) {
					t.Errorf("the old pod got %s", payload)
					return
				}
				if n == 0 {
					asking.Done()
				}
			}
		})
	}
	asking.Wait()
	if _, err := s.HandoffAnswer(WithUser(t.Context(), "bob"), &bandav1.HandoffAnswerRequest{ThreadId: "t", Accept: true}); err != nil {
		t.Fatal(err)
	}
	pods.Wait()
	for len(r.out) > 0 {
		<-r.out
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	s.pushIdTokens(ctx, "t", "token-t", r)
	if ctx.Err() != nil || len(r.out) > 0 {
		t.Errorf("the old pod still gets tokens: %v, %d messages", ctx.Err(), len(r.out))
	}
}
