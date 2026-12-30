package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

func TestAppRedirect(t *testing.T) {
	configured := []string{"exp://u.expo.dev/update/abc?channel-name=main", "exp://abc-anonymous-8081.exp.direct/--/signin"}
	for redirect, want := range map[string]bool{
		"banda://signin":                                                 true,
		"exp://localhost:8081/--/signin":                                 true,
		"exp://127.0.0.1/--/signin":                                      true, // the app in Expo Go on iOS, wherever it came from
		"exp://127.0.0.1:8081/--/signin":                                 true,
		"exp://[::1]:8081/--/signin":                                     true,
		"exp://192.168.0.30:8081/--/signin":                              true,
		"exp://10.1.2.3/--/signin":                                       true,
		"exp://172.31.0.1:19000/--/signin":                               true,
		"exp://[fd12:3456::1]:8081/--/signin":                            true,
		publishedApp:                                                     true,
		configured[0]:                                                    true,
		configured[1]:                                                    true,
		"":                                                               false,
		"/signin":                                                        false,
		"banda:signin":                                                   false,
		"banda://signin/":                                                false,
		"banda://signin?x=1":                                             false,
		"banda://signin?":                                                false,
		"banda://signin#x":                                               false,
		"banda://user@signin":                                            false,
		"banda://signin.evil.example":                                    false,
		"BANDA://signin":                                                 false,
		"https://signin":                                                 false,
		"javascript:alert(1)//signin":                                    false,
		"javascript://signin/%0aalert(1)":                                false,
		"https://192.168.0.30/--/signin":                                 false,
		"exp://evil.example/--/signin":                                   false,
		"exp://192.168.0.30.evil.example/--/signin":                      false,
		"exp://localhost.evil.example/--/signin":                         false,
		"exp://192.168.0.30@evil.example/--/signin":                      false,
		"exp://evil.example#@192.168.0.30/--/signin":                     false,
		"exp://192.168.0.30\\@evil.example/--/signin":                    false,
		"exp://8.8.8.8:8081/--/signin":                                   false,
		"exp://172.32.0.1/--/signin":                                     false,
		"exp://[::ffff:8.8.8.8]/--/signin":                               false,
		"exp://[2001:db8::1]/--/signin":                                  false,
		"exp://[fe80::1%25en0]/--/signin":                                false,
		"exp://0.0.0.0/--/signin":                                        false,
		"exp://0x7f.1/--/signin":                                         false,
		"exp://010.0.0.1/--/signin":                                      false,
		"exp://192.168.0.30:/--/signin":                                  false,
		"exp://192.168.0.30:0/--/signin":                                 false,
		"exp://192.168.0.30:99999/--/signin":                             false,
		"exp://192.168.0.30:8081/":                                       false,
		"exp://192.168.0.30:8081/--/signin/x":                            false,
		"exp://192.168.0.30:8081/x/../--/signin":                         false,
		"exp://192.168.0.30:8081/%2D-/signin":                            false,
		"exp://192.168.0.30:8081/--/signin?x=1":                          false,
		"exps://192.168.0.30:8081/--/signin":                             false,
		configured[1] + "/":                                              false,
		"exp://other.exp.direct/--/signin":                               false,
		publishedApp + "&x=1":                                            false,
		strings.Replace(publishedApp, "9086", "9087", 1):                 false, // someone else's project
		strings.Replace(publishedApp, "production", "main", 1):           false,
		strings.Replace(publishedApp, "?channel-name=production", "", 1): false,
		strings.Replace(publishedApp, "u.expo.dev", "u.expo.dev.evil.example", 1): false,
	} {
		if _, ok := appRedirect(redirect, configured); ok != want {
			t.Errorf("appRedirect(%q) = %v, want %v", redirect, ok, want)
		}
	}
}

func TestParseAppRedirects(t *testing.T) {
	got, err := ParseAppRedirects(" exp://a.exp.direct/--/signin , exps://u.expo.dev/x?y=z,")
	if err != nil || !slices.Equal(got, []string{"exp://a.exp.direct/--/signin", "exps://u.expo.dev/x?y=z"}) {
		t.Errorf("got %q, %v", got, err)
	}
	if got, err := ParseAppRedirects(""); err != nil || got != nil {
		t.Errorf("empty: got %q, %v", got, err)
	}
	for _, bad := range []string{"https://banda.example.com/x", "javascript:alert(1)", "exp://", "a.exp.direct", "exp://u@a.exp.direct/", "exp://a.exp.direct/#x", "*"} {
		if _, err := ParseAppRedirects(bad); err == nil {
			t.Errorf("%q: accepted", bad)
		}
	}
}

// RFC 7636, Appendix B.
func TestPKCE(t *testing.T) {
	const verifier, challenge = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	if !verifies(challenge, verifier) {
		t.Error("the RFC's verifier is refused")
	}
	for _, bad := range []string{"", challenge, verifier + "x"} {
		if verifies(challenge, bad) {
			t.Errorf("verifier %q accepted", bad)
		}
	}
	for c, want := range map[string]bool{
		challenge:                 true,
		"":                        false,
		challenge[:42]:            false,
		challenge + "=":           false,
		challenge[:42] + "+":      false,
		challenge[:42] + "\n":     false,
		challenge[:42] + "N":      false, // the same bytes, written differently
		strings.Repeat("A", 4096): false,
	} {
		if validChallenge(c) != want {
			t.Errorf("validChallenge(%.50q) = %v", c, !want)
		}
	}
}

func TestDeviceName(t *testing.T) {
	for in, want := range map[string]string{
		"Alice's iPhone 17": "Alice's iPhone 17", "": "Phone", " \n\t": "Phone", "a\nb\x00\u202ec": "abc", "Größe 📱": "Größe 📱",
		strings.Repeat("x", 500): strings.Repeat("x", maxDevice) + "…",
	} {
		if got := deviceName(in); got != want {
			t.Errorf("deviceName(%q) = %q, want %q", in, got, want)
		}
	}
}

// That a code works once, and a wrong verifier uses it up: app-session.spec.ts.
func TestAppCode(t *testing.T) {
	s := New(nil, nil)
	old := s.apps.newCode(appCode{expires: time.Now().Add(-time.Second)})
	if _, ok := s.apps.takeCode(old); ok {
		t.Error("an expired code worked")
	}
	s.apps.newCode(appCode{expires: time.Now().Add(-time.Second)})
	s.apps.newCode(appCode{expires: time.Now().Add(time.Minute)})
	if len(s.apps.codes) != 1 {
		t.Errorf("%d codes kept, want the unexpired one", len(s.apps.codes))
	}
	for _, body := range []string{"", "code=x", "{}", `{"code":"` + strings.Repeat("x", 5<<10) + `"}`} {
		w := httptest.NewRecorder()
		s.AppTokenHandler()(w, httptest.NewRequest("POST", "/auth/app/token", strings.NewReader(body)))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%.20q: %d", body, w.Code)
		}
	}
}

func TestBearer(t *testing.T) {
	for in, want := range map[string]struct {
		token string
		ok    bool
	}{
		"": {}, "Basic dTpw": {}, "Bearer": {}, "Bearerbanda_app_abc": {}, "Bearer banda_app_abc": {"banda_app_abc", true}, "bearer  banda_app_abc ": {"banda_app_abc", true},
		// A proxy's own token, and a runner's: never the app's.
		"Bearer eyJhbGciOi.e30.x": {}, "Bearer RUNNERTOKENWITHOUTAPREFIX": {},
	} {
		if token, ok := bearer(http.Header{"Authorization": {in}}); ok != want.ok || ok && token != want.token {
			t.Errorf("bearer(%q) = %q, %v", in, token, ok)
		}
	}
}

// A browser session from days ago can't be turned into 30 more days on a phone.
func TestAppAuthorizeNeedsFreshSignIn(t *testing.T) {
	o := &OIDC{signer: signer("secret")}
	for age, fresh := range map[time.Duration]bool{time.Minute: true, 11 * time.Minute: false, sessionTTL - time.Minute: false} {
		id, at := o.Session(http.Header{"Cookie": {"banda_session=" + o.sign("alice", time.Now().Add(sessionTTL-age))}})
		if id != "alice" || time.Since(at).Round(time.Minute) != age {
			t.Fatalf("session of %v ago: %q since %v", age, id, at)
		}
		// Without a challenge a fresh one is refused too, later and for that.
		_, err := (&Service{}).AppAuthorize(context.WithValue(WithUser(t.Context(), id), signedInKey{}, at), &bandav1.AppAuthorizeRequest{})
		if got := connect.CodeOf(err); (got == connect.CodeInvalidArgument) != fresh || (got == connect.CodeUnauthenticated) == fresh {
			t.Errorf("signed in %v ago: %v", age, err)
		}
	}
}
