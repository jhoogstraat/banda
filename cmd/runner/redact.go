package main

import (
	"cmp"
	"encoding/json"
	"os"
	"regexp"
	"slices"
	"strings"

	"google.golang.org/protobuf/reflect/protoreflect"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/redact"
)

// Anthropic keys and OAuth tokens (sk-ant-api…, sk-ant-oat…, sk-ant-ort…),
// GitHub's tokens: installation (ghs_, which git gets from the API),
// user (ghu_, ghr_, gho_), personal (ghp_, github_pat_), and GitLab's
// personal (glpat-) and application secrets (gloas-). GitLab's OAuth tokens
// have no shape to match: git's comes from the API at use time.
var (
	// tokenStarts is how these begin, for text that arrives in pieces.
	tokenStarts = []string{"sk-ant-", "gho_", "ghp_", "ghs_", "ghu_", "ghr_", "github_pat_", "glpat-", "gloas-"}

	anthropicToken = regexp.MustCompile(`sk-ant-[A-Za-z0-9_-]{8,}`)
	gitHubToken    = regexp.MustCompile(`\b(?:gh[opsur]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|gl(?:pat|oas)-[A-Za-z0-9_-]{16,})`)
)

// clean removes credentials the agent can reach in its sandbox (the owner's
// Claude login, API key and secrets, the team's secrets, the git and runner
// tokens, identity tokens) from text that leaves the pod, so they never end up in Banda's
// database or in front of teammates. The secrets are the variables named in
// BANDA_SECRET_NAMES; the pod's environment is fixed at start.
func clean(s string) string {
	s = anthropicToken.ReplaceAllString(s, "[redacted]")
	s = gitHubToken.ReplaceAllString(s, "[redacted]")
	for _, v := range secretValues() {
		s = strings.ReplaceAll(s, v, "[redacted]")
	}
	return strings.ToValidUTF8(s, "�") // protobuf strings must be UTF-8
}

// secretValues are the values clean removes, longest first: one may contain another.
func secretValues() []string {
	var values []string
	for _, name := range append([]string{"GIT_TOKEN", "BANDA_RUNNER_TOKEN", "ANTHROPIC_API_KEY"}, strings.Split(os.Getenv("BANDA_SECRET_NAMES"), ",")...) {
		if v := os.Getenv(name); len(v) >= 4 { // shorter ones would redact ordinary text
			values = append(values, v, jsonEscaped(v)) // tool inputs are raw JSON
		}
	}
	values = append(values, ids.values()...) // JWTs need no JSON escaping
	slices.SortFunc(values, func(a, b string) int { return cmp.Compare(len(b), len(a)) })
	return values
}

// jsonEscaped is v as it appears inside a JSON string.
func jsonEscaped(v string) string {
	var b strings.Builder
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.Encode(v)
	out := strings.TrimSpace(b.String())
	return out[1 : len(out)-1]
}

// scrub redacts every text in e. Not its ids, which pair a call with its result
// and a request with its answer: a short secret may well be part of one.
func scrub(e *bandav1.Event) {
	redact.Message(e, func(field protoreflect.Name, s string) string {
		if field == "id" || strings.HasSuffix(string(field), "_id") {
			return s
		}
		return clean(s)
	})
}
