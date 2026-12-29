package forge

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// client calls a forge's API as whoever auth is. It never retries: a poll
// that fails is retried by the next poll, a person's action by the person.
type client struct {
	name string // the forge's, for messages
	root string // what paths are under
	auth string // the Authorization header, if any
	fix  string // what to do about a refused token
	// refused, if set, hears of a 401.
	refused func()
}

// newClient calls the API of the forge at base with a user's or an app's token.
func newClient(kind, base string, t Token) client {
	c := client{name: kinds[kind].name, root: base + "/api/v3", auth: "Bearer " + t.Value, fix: t.Fix}
	switch {
	case kind == GitLab:
		c.root = base + "/api/v4"
	case base == "https://github.com":
		c.root = "https://api.github.com"
	}
	return c
}

// do sends in, as JSON or (url.Values) as a form, and decodes the answer
// into out; either may be nil. Anything but a success is an *Error.
func (c client) do(ctx context.Context, method, path string, in, out any) error {
	var body io.Reader
	contentType := "application/json"
	if form, ok := in.(url.Values); ok {
		contentType, body = "application/x-www-form-urlencoded", strings.NewReader(form.Encode())
	} else if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.root+path, body)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", contentType)
	}
	if c.auth != "" {
		req.Header.Set("Authorization", c.auth)
	}
	req.Header.Set("User-Agent", "Banda") // GitHub refuses requests without one
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	res, err := httpClient().Do(req)
	if err != nil {
		var ue *url.Error // names the address, which may be internal
		if errors.As(err, &ue) && !errors.Is(err, context.Canceled) {
			return &Error{Code: connect.CodeUnavailable, Msg: c.name + " couldn't be reached"}
		}
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized && c.refused != nil {
		c.refused()
	}
	if res.StatusCode >= 300 {
		return c.fail(res)
	}
	if out == nil {
		return nil
	}
	if err := json.NewDecoder(res.Body).Decode(out); err != nil {
		return &Error{Code: connect.CodeUnavailable, Msg: c.name + " answered something Banda can't read"}
	}
	return nil
}

// httpTimeout ends a request to a forge that doesn't answer.
var httpTimeout = 30 * time.Second

func httpClient() *http.Client { return &http.Client{Timeout: httpTimeout} }

// Error is a forge's answer, made safe for clients, with the code they get;
// anything else is internal.
type Error struct {
	Code connect.Code
	Msg  string
	// Status is the HTTP status, 0 if there was none.
	Status int
}

func (e *Error) Error() string { return e.Msg }

// Unwrap is what Connect answers the client with.
func (e *Error) Unwrap() error { return connect.NewError(e.Code, e.Msg) }

// Status is the HTTP status a forge refused a request with, 0 if err isn't that.
func Status(err error) int {
	var fe *Error
	if errors.As(err, &fe) {
		return fe.Status
	}
	return 0
}

// fail is what an unsuccessful answer means.
func (c client) fail(res *http.Response) error {
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<16))
	var answer struct{ Message, Error, Errors any }
	json.Unmarshal(b, &answer) // a proxy's error page isn't JSON: no message then
	msg := words(answer.Message)
	if msg == "" {
		msg = words(answer.Error)
	}
	if more := words(answer.Errors); more != "" { // GitHub's details
		msg += "; " + more
	}
	if msg == "insufficient_scope" { // a write_repository token as GITLAB_TOKEN
		msg = "it needs the api scope"
	}
	status := res.StatusCode
	// GitHub answers 403 for both of its rate limits, with one of these headers.
	if status == http.StatusForbidden && (res.Header.Get("X-RateLimit-Remaining") == "0" || res.Header.Get("Retry-After") != "") {
		status = http.StatusTooManyRequests
	}
	return c.refusal(status, msg)
}

// refusal is the Error for an HTTP status and the forge's message.
func (c client) refusal(status int, msg string) error {
	msg = strings.TrimSpace(msg)
	if len(msg) > 300 {
		msg = strings.ToValidUTF8(msg[:300], "") + "…"
	}
	switch {
	case status == http.StatusUnauthorized:
		return &Error{connect.CodeFailedPrecondition, c.name + " refused the token: " + c.fix, status}
	case status == http.StatusTooManyRequests:
		return &Error{connect.CodeResourceExhausted, c.name + "'s rate limit is used up; Banda tries again later", status}
	case status == http.StatusForbidden:
		return &Error{connect.CodeFailedPrecondition, c.name + " doesn't let this token do that: " + msg, status}
	case status == http.StatusNotFound:
		return &Error{connect.CodeNotFound, c.name + " has no such pull request, or the token can't see it", status}
	case status < 500:
		return &Error{connect.CodeFailedPrecondition, c.name + ": " + msg, status}
	}
	return &Error{connect.CodeUnavailable, fmt.Sprintf("%s answered %d", c.name, status), status}
}

// words is a forge's error message, whichever shape it has: text, a list,
// GitHub's {message, code}, or GitLab's messages per field.
func words(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case []any:
		var out []string
		for _, e := range v {
			out = append(out, words(e))
		}
		return strings.Join(out, ", ")
	case map[string]any:
		if s := cmp.Or(words(v["message"]), words(v["code"])); s != "" {
			return s
		}
		var out []string
		for _, k := range slices.Sorted(maps.Keys(v)) {
			out = append(out, k+": "+words(v[k]))
		}
		return strings.Join(out, ", ")
	}
	return ""
}

// together makes calls at once, and returns the first one's error that failed.
func together(calls ...func() error) error {
	errs := make([]error, len(calls))
	var wg sync.WaitGroup
	for i, call := range calls {
		wg.Go(func() { errs[i] = call() })
	}
	wg.Wait()
	return cmp.Or(errs...)
}

func stamp(t *time.Time) *timestamppb.Timestamp {
	if t == nil {
		return nil
	}
	return timestamppb.New(*t)
}
