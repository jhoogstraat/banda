package api

import (
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/reflect/protoreflect"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/redact"
)

// handedOut remembers, per thread, the git credentials GitCredential gave
// its runner until they expire, so whatever the runner sends back is stored
// and broadcast without them (redactRunner). The runner redacts known token
// shapes itself, but GitLab's OAuth tokens have none, and the pod is
// untrusted: the API redacts what it knows it handed out.
type handedOut struct {
	mu sync.Mutex
	m  map[string][]credential // thread
}

type credential struct {
	value   string
	expires time.Time
}

// credentialTTL bounds how long a credential without an expiry is remembered.
const credentialTTL = 2 * time.Hour

// remember notes a credential handed to thread's runner.
func (h *handedOut) remember(thread, value string, expires time.Time) {
	if len(value) < 8 { // shorter would redact ordinary text
		return
	}
	if expires.IsZero() {
		expires = time.Now().Add(credentialTTL)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.m == nil {
		h.m = map[string][]credential{}
	}
	cs := h.m[thread][:0:0]
	for _, c := range h.m[thread] {
		if c.value != value && time.Now().Before(c.expires) {
			cs = append(cs, c)
		}
	}
	h.m[thread] = append(cs, credential{value, expires})
}

// live is what thread's runner holds now: current and previous after a rotation.
func (h *handedOut) live(thread string) []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []string
	for _, c := range h.m[thread] {
		if time.Now().Before(c.expires) {
			out = append(out, c.value)
		}
	}
	if len(out) == 0 {
		delete(h.m, thread)
	}
	return out
}

// redactRunner replaces the credentials handed to thread's runner with
// [redacted] in every string and bytes field of msg: events (tool output,
// agent text), terminal output, diffs, files. Preview traffic passes as it
// is: it isn't stored, and changing its bytes would break the app.
// ponytail: a token split across two terminal chunks slips through; buffer a token's length if that matters.
func (s *Service) redactRunner(thread string, r *runner, msg *bandav1.ConnectRequest) {
	if msg.GetHttpTunnel() != nil {
		return
	}
	values := s.handedOut.live(thread)
	clean := func(s string) string {
		for _, v := range values {
			s = strings.ReplaceAll(s, v, "[redacted]")
		}
		return s
	}
	r.deltas.Event(msg.GetEvent(), values, clean)
	if len(values) > 0 {
		redact.Message(msg, func(_ protoreflect.Name, s string) string { return clean(s) })
	}
}
