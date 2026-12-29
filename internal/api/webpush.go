package api

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Web push (RFC 8030): a POST to the browser's push service, with the
// payload encrypted to the browser (RFC 8291) so the service can't read it,
// signed for by the API's VAPID key (RFC 8292).

// VAPID is the API's push key, from the Secret banda-push.
type VAPID struct {
	key    *ecdsa.PrivateKey
	Public []byte // uncompressed P-256, what browsers subscribe with
	// Subject is the contact push services see: PUBLIC_URL.
	Subject string
}

// FirstVAPIDKey makes the Secret banda-push's content.
func FirstVAPIDKey() (map[string][]byte, error) {
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	der, err := x509.MarshalPKCS8PrivateKey(k)
	return map[string][]byte{"vapid.der": der}, err
}

func NewVAPID(keys map[string][]byte, subject string) (*VAPID, error) {
	k, err := x509.ParsePKCS8PrivateKey(keys["vapid.der"])
	if err != nil {
		return nil, err
	}
	key, ok := k.(*ecdsa.PrivateKey)
	if !ok || key.Curve != elliptic.P256() {
		return nil, errors.New("vapid.der is not a P-256 key")
	}
	pub, err := key.PublicKey.ECDH()
	if err != nil {
		return nil, err
	}
	return &VAPID{key: key, Public: pub.Bytes(), Subject: subject}, nil
}

var b64 = base64.RawURLEncoding

// authorization is the VAPID header for a push service's origin.
func (v *VAPID) authorization(audience string) (string, error) {
	claims, _ := json.Marshal(map[string]any{"aud": audience, "exp": time.Now().Add(12 * time.Hour).Unix(), "sub": v.Subject})
	signed := b64.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + b64.EncodeToString(claims)
	digest := sha256.Sum256([]byte(signed))
	r, s, err := ecdsa.Sign(rand.Reader, v.key, digest[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return "vapid t=" + signed + "." + b64.EncodeToString(sig) + ", k=" + b64.EncodeToString(v.Public), nil
}

// encrypt is RFC 8291's aes128gcm: one record, from a fresh key and salt.
func encrypt(p256dh, auth, plaintext []byte) ([]byte, error) {
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	return encryptWith(key, salt, p256dh, auth, plaintext)
}

func encryptWith(key *ecdh.PrivateKey, salt, p256dh, auth, plaintext []byte) ([]byte, error) {
	ua, err := ecdh.P256().NewPublicKey(p256dh)
	if err != nil {
		return nil, fmt.Errorf("p256dh: %w", err)
	}
	shared, err := key.ECDH(ua)
	if err != nil {
		return nil, err
	}
	as := key.PublicKey().Bytes()
	ikm, err := hkdf.Key(sha256.New, shared, auth, "WebPush: info\x00"+string(p256dh)+string(as), 32)
	if err != nil {
		return nil, err
	}
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, err
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// Header: salt, record size, key id (the sender's public key).
	out := append(bytes.Clone(salt), binary.BigEndian.AppendUint32(nil, 4096)...)
	out = append(append(out, byte(len(as))), as...)
	return gcm.Seal(out, nonce, append(plaintext, 2), nil), nil // 2: the last record
}

// pushHosts are the push services browsers subscribe with (Chrome, Firefox,
// Safari, Edge). An endpoint is a URL the browser chose that the API POSTs
// to, so anything else is refused.
var pushHosts = []string{"fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"}

// PushTestURL is, in tests only, a fake push service whose endpoints are allowed too (TEST_PUSH_URL).
var PushTestURL string

// checkEndpoint refuses an endpoint that isn't a known push service's.
func checkEndpoint(endpoint string) error {
	if PushTestURL != "" && strings.HasPrefix(endpoint, PushTestURL+"/") {
		return nil
	}
	u, err := url.Parse(endpoint)
	if err == nil && u.Scheme == "https" && u.Port() == "" && u.User == nil {
		for _, h := range pushHosts {
			if u.Hostname() == h || strings.HasSuffix(u.Hostname(), "."+h) {
				return nil
			}
		}
	}
	return fmt.Errorf("this browser's push service (%s) isn't one Banda knows", hostOf(endpoint))
}

// hostOf is what may be logged of an endpoint: the rest is a bearer URL.
func hostOf(endpoint string) string {
	if expoToken.MatchString(endpoint) {
		return expoHost
	}
	if u, err := url.Parse(endpoint); err == nil && u.Host != "" {
		return u.Host
	}
	return "?"
}

var pushClient = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// errGone: the subscription is no more (404, 410), forget it.
var errGone = errors.New("subscription gone")

// errRetry: the push service didn't take it for now (429, 5xx, unreachable).
var errRetry = errors.New("try again later")

// pushMessage is what a notification shows (web/src/lib/show.ts).
type pushMessage struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Href  string `json:"href"`
	Kind  string `json:"kind"`
}

// pushTTL is how long a push service keeps a message for a device it can't reach, in seconds.
const pushTTL = 24 * 3600

func (m pushMessage) shortBody() string {
	if r := []rune(m.Body); len(r) > 120 {
		return string(r[:119]) + "…"
	}
	return m.Body
}

// urgency is "high" (RFC 8030's Urgency and Expo's priority), "normal" for news.
func (m pushMessage) urgency() string {
	if m.Kind == "done" {
		return "normal"
	}
	return "high"
}

// send pushes m to one subscription.
func (v *VAPID) send(ctx context.Context, endpoint string, p256dh, auth []byte, m pushMessage) error {
	if err := checkEndpoint(endpoint); err != nil {
		return err
	}
	m.Body = m.shortBody()
	plain, _ := json.Marshal(m)
	body, err := encrypt(p256dh, auth, plain)
	if err != nil {
		return err
	}
	u, _ := url.Parse(endpoint)
	vapid, err := v.authorization(u.Scheme + "://" + u.Host)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	topic := sha256.Sum256([]byte(m.Href)) // the vendor sees it: no path
	for k, v := range map[string]string{"Authorization": vapid, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
		"TTL": strconv.Itoa(pushTTL), "Urgency": m.urgency(), "Topic": b64.EncodeToString(topic[:24])} {
		req.Header.Set(k, v)
	}
	res, err := pushClient.Do(req)
	if err != nil {
		return fmt.Errorf("push to %s: %w (%w)", hostOf(endpoint), errors.Unwrap(err), errRetry) // the url.Error names the endpoint
	}
	res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		return errGone
	case res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500:
		return fmt.Errorf("push to %s: %s (%w)", hostOf(endpoint), res.Status, errRetry)
	case res.StatusCode/100 != 2:
		return fmt.Errorf("push to %s: %s", hostOf(endpoint), res.Status)
	}
	return nil
}
