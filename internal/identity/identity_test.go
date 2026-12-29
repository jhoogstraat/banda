package identity

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
)

// serve starts an issuer on a test server, at the server's URL.
func serve(t *testing.T, keys map[string][]byte) (*Issuer, *httptest.Server) {
	t.Helper()
	var i *Issuer
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { i.Handler().ServeHTTP(w, r) }))
	t.Cleanup(srv.Close)
	var err error
	if i, err = New(srv.URL, keys); err != nil {
		t.Fatal(err)
	}
	return i, srv
}

func firstKey(t *testing.T) map[string][]byte {
	t.Helper()
	k, err := FirstKey()
	if err != nil {
		t.Fatal(err)
	}
	return k
}

// Every key is published; the newest due one signs, a future one not yet.
func TestKeys(t *testing.T) {
	now := time.Now()
	old, current, future := pemKey(t, now.Add(-time.Hour)), pemKey(t, now.Add(-time.Minute)), pemKey(t, now.Add(time.Hour))
	keys := map[string][]byte{}
	for _, k := range []map[string][]byte{old, current, future} {
		for n, v := range k {
			keys[n] = v
		}
	}
	i, srv := serve(t, keys)
	r, err := http.Get(srv.URL + JWKSPath)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var jwks struct {
		Keys []struct{ Kid, Kty, Alg, Use, N, E string }
	}
	if err := json.NewDecoder(r.Body).Decode(&jwks); err != nil {
		t.Fatal(err)
	}
	if len(jwks.Keys) != 3 || jwks.Keys[0].Kty != "RSA" || jwks.Keys[0].Alg != "RS256" || jwks.Keys[0].E != "AQAB" {
		t.Fatalf("jwks: %+v", jwks)
	}
	if got, want := i.signer(now).pub.KeyID, i.keys[1].pub.KeyID; got != want {
		t.Errorf("signs with %s, want the current key %s", got, want)
	}
	if got, want := i.signer(now.Add(2*time.Hour)).pub.KeyID, i.keys[2].pub.KeyID; got != want {
		t.Errorf("after its time signs with %s, want the future key %s", got, want)
	}
	// Tokens of every published key verify.
	p, err := oidc.NewProvider(context.Background(), srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Time{now, now.Add(2 * time.Hour)} {
		tok, _ := i.Mint(Claims{Audience: "a", Email: "a@b"}, at)
		v := p.Verifier(&oidc.Config{ClientID: "a", Now: func() time.Time { return at }})
		if _, err := v.Verify(context.Background(), tok); err != nil {
			t.Errorf("at %v: %v", at, err)
		}
	}
}

// pemKey is a PKCS#1 key (openssl genrsa) due at from.
func pemKey(t *testing.T, from time.Time) map[string][]byte {
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return map[string][]byte{strconv.FormatInt(from.Unix(), 10) + ".pem": pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(k)})}
}

func TestBadKeys(t *testing.T) {
	small, _ := rsa.GenerateKey(rand.Reader, 1024)
	der, _ := x509.MarshalPKCS8PrivateKey(small)
	for name, keys := range map[string]map[string][]byte{
		"none":     {},
		"name":     {"key.pem": []byte("x")},
		"not pem":  {"1.pem": []byte("hello")},
		"1024 bit": {"1.pem": pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})},
	} {
		if _, err := New("https://banda.example", keys); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
