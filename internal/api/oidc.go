package api

import (
	"cmp"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/jhoogstraat/banda/internal/store"
)

const (
	sessionCookie = "banda_session"
	flowCookie    = "banda_oidc" // state, PKCE verifier and next, only during a login
	sessionTTL    = 7 * 24 * time.Hour
)

// OIDCConfig configures single sign-on. SessionSecret may be empty. Provider
// names the provider on Banda's sign-in page ("Sign in with SSO" if empty).
// DexURL (e.g. http://dex.banda.svc:5556) is a bundled Dex whose issuer is
// $PUBLIC_URL/dex, as in dev behind Vite: the API proxies /dex/ to it for
// browsers and reaches it directly itself.
type OIDCConfig struct {
	Issuer, ClientID, ClientSecret, PublicURL, SessionSecret, DexURL, Provider string
}

// OIDC signs users in through any OIDC provider (authorization code flow
// with PKCE) and authenticates API calls by a signed session cookie.
type OIDC struct {
	store    *store.Store
	oauth    oauth2.Config
	verifier *oidc.IDTokenVerifier
	signer
	secure   bool
	client   *http.Client // to the provider: discovery, keys, token exchange
	dex      *url.URL
	provider string
}

func NewOIDC(ctx context.Context, st *store.Store, c OIDCConfig) (*OIDC, error) {
	client, dex := http.DefaultClient, (*url.URL)(nil)
	if c.DexURL != "" {
		issuer, err := url.Parse(c.Issuer)
		if err == nil {
			dex, err = url.Parse(c.DexURL)
		}
		if err != nil {
			return nil, err
		}
		client = &http.Client{Transport: dexTransport(issuer, dex, http.DefaultTransport)}
	}
	p, err := oidc.NewProvider(oidc.ClientContext(ctx, client), c.Issuer)
	if err != nil {
		return nil, err
	}
	secret := []byte(c.SessionSecret)
	if len(secret) == 0 {
		secret = make([]byte, 32)
		rand.Read(secret)
		log.Print("SESSION_SECRET is empty: using a random one, sessions won't survive a restart")
	}
	return &OIDC{
		store:    st,
		verifier: p.Verifier(&oidc.Config{ClientID: c.ClientID}),
		signer:   secret,
		secure:   strings.HasPrefix(c.PublicURL, "https://"),
		client:   client,
		dex:      dex,
		provider: cmp.Or(c.Provider, "SSO"),
		oauth: oauth2.Config{
			ClientID:     c.ClientID,
			ClientSecret: c.ClientSecret,
			Endpoint:     p.Endpoint(),
			RedirectURL:  c.PublicURL + "/auth/callback",
			Scopes:       []string{oidc.ScopeOpenID, "profile", "email"},
		},
	}, nil
}

// Mount adds the browser routes of the login flow, and the bundled Dex's.
// The sign-in page is the web app's /signin: it reads the provider's name
// from /auth/provider, and the flow returns to it when it fails
// (?error=state|denied|failed) and after signing out (?signed-out).
func (o *OIDC) Mount(mux *http.ServeMux) {
	mux.HandleFunc("GET /auth/provider", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(o.provider)) })
	mux.HandleFunc("GET /auth/login", o.login)
	mux.HandleFunc("GET /auth/callback", o.callback)
	mux.HandleFunc("GET /auth/logout", o.logout)
	if o.dex != nil {
		mux.Handle("/dex/", httputil.NewSingleHostReverseProxy(o.dex))
	}
}

// dexTransport sends the API's own requests for the issuer's origin (the
// public URL, where browsers reach Dex through the proxy in Mount) straight
// to Dex: an API behind an ingress needn't reach its own public address, and
// discovery works before it listens. Paths stay, as Dex serves under its
// issuer's path (/dex). Only provider requests use this client, so the
// origin alone tells them apart.
func dexTransport(issuer, dex *url.URL, next http.RoundTripper) http.RoundTripper {
	return roundTripper(func(r *http.Request) (*http.Response, error) {
		if r.URL.Scheme == issuer.Scheme && r.URL.Host == issuer.Host {
			r = r.Clone(r.Context())
			r.URL.Scheme, r.URL.Host, r.Host = dex.Scheme, dex.Host, ""
		}
		return next.RoundTrip(r)
	})
}

type roundTripper func(*http.Request) (*http.Response, error)

func (f roundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func (o *OIDC) login(w http.ResponseWriter, r *http.Request) {
	state, verifier := rand.Text(), oauth2.GenerateVerifier()
	flow := url.Values{"state": {state}, "verifier": {verifier}, "next": {r.URL.Query().Get("next")}}
	http.SetCookie(w, o.cookie(flowCookie, flow.Encode(), 600))
	http.Redirect(w, r, o.oauth.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier)), http.StatusFound)
}

func (o *OIDC) callback(w http.ResponseWriter, r *http.Request) {
	var flow url.Values
	c, err := r.Cookie(o.name(flowCookie))
	if err == nil {
		flow, err = url.ParseQuery(c.Value)
	}
	q := r.URL.Query()
	if err != nil || q.Get("state") == "" || q.Get("state") != flow.Get("state") {
		http.Redirect(w, r, "/signin?error=state", http.StatusFound)
		return
	}
	http.SetCookie(w, o.cookie(flowCookie, "", -1))
	back := func(reason string) {
		http.Redirect(w, r, "/signin?"+url.Values{"error": {reason}, "next": {localPath(flow.Get("next"))}}.Encode(), http.StatusFound)
	}
	if e := q.Get("error"); e != "" { // e.g. access_denied
		log.Printf("login: the provider refused: %s %s", e, q.Get("error_description"))
		back("denied")
		return
	}
	fail := func(err error) {
		log.Printf("login: %v", err)
		back("failed")
	}
	tok, err := o.oauth.Exchange(context.WithValue(r.Context(), oauth2.HTTPClient, o.client), q.Get("code"), oauth2.VerifierOption(flow.Get("verifier")))
	if err != nil {
		fail(err)
		return
	}
	raw, _ := tok.Extra("id_token").(string)
	idt, err := o.verifier.Verify(r.Context(), raw)
	if err != nil {
		fail(err)
		return
	}
	var claims struct {
		Name     string `json:"name"`
		Username string `json:"preferred_username"`
		Email    string `json:"email"`
		Verified any    `json:"email_verified"` // some providers send "false"
	}
	if err := idt.Claims(&claims); err != nil {
		fail(err)
		return
	}
	u := store.User{ID: idt.Subject, Name: cmp.Or(claims.Name, claims.Username, claims.Email, idt.Subject), Email: claims.Email,
		EmailVerified: emailVerified(claims.Verified)}
	if err := o.store.UpsertUser(r.Context(), u); err != nil {
		fail(err)
		return
	}
	http.SetCookie(w, o.cookie(sessionCookie, o.sign(u.ID, time.Now().Add(sessionTTL)), int(sessionTTL.Seconds())))
	http.Redirect(w, r, localPath(flow.Get("next")), http.StatusFound)
}

// emailVerified reads the email_verified claim: only false says unverified.
// Without it the email is trusted, as Kubernetes does, since Entra ID omits it.
func emailVerified(claim any) bool {
	return claim != false && claim != "false"
}

// localPath returns next if it is a plain path on this site, else "/": no
// open redirect. Browsers read backslashes like slashes and drop control
// characters, so those are refused too.
func localPath(next string) string {
	u, err := url.Parse(next)
	if err != nil || u.Scheme != "" || u.Host != "" || !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") ||
		strings.ContainsFunc(next, func(r rune) bool { return r == '\\' || r < ' ' || r == 0x7f }) {
		return "/"
	}
	return next
}

func (o *OIDC) logout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, o.cookie(sessionCookie, "", -1))
	http.Redirect(w, r, "/signin?signed-out", http.StatusFound)
}

// name prefixes cookies with __Host- over https, so that no other host of the
// site (a preview origin on a sibling subdomain) can set them for Banda's.
// ponytail: plain http has no such guard; see PLAN.md, Preview.
func (o *OIDC) name(cookie string) string {
	if o.secure {
		return "__Host-" + cookie
	}
	return cookie
}

func (o *OIDC) cookie(name, value string, maxAge int) *http.Cookie {
	return &http.Cookie{Name: o.name(name), Value: value, Path: "/", MaxAge: maxAge, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: o.secure}
}

// signer signs short values, e.g. a session: base64url("value|expiry") + "." +
// base64url(HMAC-SHA256 of the first part).
type signer []byte

func (k signer) sign(value string, exp time.Time) string {
	msg := base64.RawURLEncoding.EncodeToString([]byte(value + "|" + strconv.FormatInt(exp.Unix(), 10)))
	return msg + "." + base64.RawURLEncoding.EncodeToString(k.mac(msg))
}

func (k signer) mac(msg string) []byte {
	h := hmac.New(sha256.New, k)
	h.Write([]byte(msg))
	return h.Sum(nil)
}

// verify returns the value of an untampered, unexpired token.
func (k signer) verify(token string, now time.Time) (string, bool) {
	value, _, ok := k.open(token, now)
	return value, ok
}

// open is verify, and when the token expires.
func (k signer) open(token string, now time.Time) (value string, exp time.Time, ok bool) {
	msg, sig, _ := strings.Cut(token, ".")
	got, err := base64.RawURLEncoding.DecodeString(sig)
	if err != nil || !hmac.Equal(got, k.mac(msg)) {
		return "", exp, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(msg)
	i := strings.LastIndexByte(string(raw), '|')
	if err != nil || i < 0 {
		return "", exp, false
	}
	unix, err := strconv.ParseInt(string(raw[i+1:]), 10, 64)
	return string(raw[:i]), time.Unix(unix, 0), err == nil && now.Unix() < unix
}

type signedInKey struct{}

// Interceptor authenticates browsers' calls by session cookie; the phone app's
// are AppAuth's. RunnerService calls carry their own token and pass through.
func (o *OIDC) Interceptor() connect.ServerInterceptor {
	return func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			if strings.HasPrefix(spec.Procedure, "/banda.v1.RunnerService/") {
				return next(ctx, spec, stream)
			}
			if info, ok := connect.CallInfoForServerContext(ctx); ok {
				if id, at, ok := o.session(info.RequestHeader().Get("Cookie")); ok {
					return next(context.WithValue(WithUser(ctx, id), signedInKey{}, at), spec, stream)
				}
			}
			return connect.NewError(connect.CodeUnauthenticated, "sign in required")
		}
	}
}

// User is the signed-in user of a plain HTTP request, or "".
func (o *OIDC) User(r *http.Request) string {
	id, _, _ := o.session(r.Header.Get("Cookie"))
	return id
}

// session returns the user of the session cookie in a Cookie header, and when
// they signed in. Code on
// the same host (a previewed app on another port) can add a banda_session of
// its own with a narrower path, which browsers send first: a request with
// sessions of two users is refused rather than run as the planted one.
func (o *OIDC) session(header string) (user string, at time.Time, ok bool) {
	cookies, _ := http.ParseCookie(header)
	for _, c := range cookies {
		if id, exp, ok := o.open(c.Value, time.Now()); c.Name == o.name(sessionCookie) && ok {
			if user != "" && id != user {
				return "", at, false
			}
			user, at = id, exp.Add(-sessionTTL)
		}
	}
	return user, at, user != ""
}
