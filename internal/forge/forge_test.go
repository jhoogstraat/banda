package forge

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

func TestRepo(t *testing.T) {
	c := Config{Hosts: map[string]string{"git.corp.example": GitLab, "ghe.corp": GitHub, "git.corp.example:8443": GitLab}}
	for url, want := range map[string]Repo{
		"https://github.com/o/r.git":        {GitHub, "github.com", "o/r"},
		"git@github.com:o/r.git":            {GitHub, "github.com", "o/r"},
		"ssh://git@github.com/o/r":          {GitHub, "github.com", "o/r"},
		"https://GitLab.com/g/sub/p.git/":   {GitLab, "gitlab.com", "g/sub/p"},
		"https://git.corp.example/team/app": {GitLab, "git.corp.example", "team/app"},
		"https://ghe.corp/o/r":              {GitHub, "ghe.corp", "o/r"},
		"https://example.com/o/r.git":       {},
		"git://e2e-git/plain.git":           {},
		"https://github.com/o":              {},
		"https://github.com/o/r/tree/main":  {}, // not a repository
		"file:///opt/e2e/plain.git":         {},
		// Another port is another server: a known forge only where FORGE_HOSTS names that host:port.
		"https://github.com:443/o/r":             {GitHub, "github.com", "o/r"},
		"ssh://git@gitlab.com:22/g/p":            {GitLab, "gitlab.com", "g/p"},
		"https://github.com:8443/o/r":            {},
		"http://gitlab.com:8080/g/p":             {},
		"https://ghe.corp:8443/o/r":              {},
		"https://git.corp.example:8443/team/app": {GitLab, "git.corp.example:8443", "team/app"},
	} {
		got, ok := c.Repo(url)
		if got != want || ok != (want.Kind != "") {
			t.Errorf("Repo(%q) = %+v, %v; want %+v", url, got, ok, want)
		}
	}
	if h, err := ParseHosts("a=github, b=gitlab, Git.Corp:8443=gitlab"); err != nil || h["git.corp:8443"] != GitLab {
		t.Error(h, err)
	}
	if _, err := ParseHosts("a=gitea"); err == nil {
		t.Error("ParseHosts accepted an unknown kind")
	}
}

// fake is a forge API: routes by "METHOD path", recording what was posted.
type fake struct {
	t      *testing.T
	mu     sync.Mutex
	routes map[string]any // a body to answer, or func(*http.Request) (int, any)
	posted map[string]map[string]any
	auth   []string
}

func newFake(t *testing.T, routes map[string]any) (*fake, string) {
	f := &fake{t: t, routes: routes, posted: map[string]map[string]any{}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	key := r.Method + " " + r.URL.EscapedPath()
	f.mu.Lock()
	f.auth = append(f.auth, r.Header.Get("Authorization")+r.Header.Get("Private-Token"))
	if b, _ := io.ReadAll(r.Body); len(b) > 0 {
		var m map[string]any
		json.Unmarshal(b, &m)
		f.posted[key] = m
	}
	route, ok := f.routes[key]
	f.mu.Unlock()
	status, body := http.StatusOK, route
	if fn, isFn := route.(func(*http.Request) (int, any)); isFn {
		status, body = fn(r)
	}
	if !ok {
		status, body = http.StatusNotFound, map[string]string{"message": "Not Found"}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

func open(t *testing.T, kind, base string) Forge {
	r := Repo{Kind: kind, Host: "forge.test", Path: "o/r"}
	return Config{TestURL: base}.Open(r, Token{Value: "tok", Fix: "check GIT_TOKEN in Settings"})
}

const gh = "/api/v3/repos/o/r"

// pullAnswer is the shape of GitHub's answer to pullQuery, taken from one of
// cli/cli's pull requests.
const pullAnswer = `{"data": {"repository": {"mergeCommitAllowed": false, "squashMergeAllowed": true, "rebaseMergeAllowed": true, "pullRequest": {
	"id": "PR_1", "url": "https://x/pull/8", "title": "T", "body": "B", "state": "OPEN", "isDraft": false, "mergeStateStatus": "BLOCKED",
	"author": {"__typename": "User", "login": "alice"}, "headRefName": "banda/x", "baseRefName": "main", "additions": 5, "deletions": 2, "changedFiles": 1,
	"mergedAt": null, "mergedBy": null, "labels": {"nodes": [{"name": "bug"}]},
	"reviewRequests": {"nodes": [{"requestedReviewer": null}, {"requestedReviewer": {"__typename": "User", "login": "carol"}}]},
	"reviews": {"nodes": [
		{"id": "R1", "author": {"__typename": "User", "login": "bob"}, "state": "CHANGES_REQUESTED", "body": "fix it", "submittedAt": "2026-01-01T10:00:00Z"},
		{"id": "R2", "author": {"__typename": "User", "login": "bob"}, "state": "COMMENTED", "body": "", "submittedAt": "2026-01-01T11:00:00Z"},
		{"id": "R3", "author": {"__typename": "User", "login": "alice"}, "state": "PENDING", "body": "not sent", "submittedAt": null},
		{"id": "R4", "author": {"__typename": "Bot", "login": "robot"}, "state": "COMMENTED", "body": "beep", "submittedAt": "2026-01-01T13:00:00Z"}]},
	"comments": {"nodes": [{"id": "C5", "author": null, "body": "hi", "createdAt": "2026-01-01T09:00:00Z"}]},
	"reviewThreads": {"nodes": [{"id": "T1", "isResolved": true, "path": "a.go", "line": 3, "comments": {"nodes": [
		{"id": "L1", "author": {"__typename": "User", "login": "bob"}, "state": "SUBMITTED", "body": "here", "createdAt": "2026-01-01T10:00:01Z", "diffHunk": "@@"},
		{"id": "L2", "author": {"__typename": "User", "login": "alice"}, "state": "SUBMITTED", "body": "ok", "createdAt": "2026-01-01T12:00:00Z"},
		{"id": "L3", "author": {"__typename": "User", "login": "alice"}, "state": "PENDING", "body": "a draft", "createdAt": "2026-01-01T12:30:00Z"}]}}]},
	"commits": {"nodes": [{"commit": {"statusCheckRollup": {"contexts": {"nodes": [
		{"name": "test", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://ci/1", "startedAt": "2026-01-01T10:00:00Z", "checkSuite": {"workflowRun": {"event": "push", "workflow": {"name": "CI"}}}},
		{"name": "lint", "status": "COMPLETED", "conclusion": "FAILURE", "startedAt": "2026-01-01T10:00:00Z", "checkSuite": {"workflowRun": null}},
		{"name": "lint", "status": "IN_PROGRESS", "conclusion": null, "startedAt": "2026-01-01T11:00:00Z", "checkSuite": {"workflowRun": null}},
		{"context": "deploy", "state": "SUCCESS", "targetUrl": "https://d", "createdAt": "2026-01-01T10:00:00Z"}]}}}}]}}}}}`

func TestGitHub(t *testing.T) {
	ctx := context.Background()
	f, base := newFake(t, map[string]any{
		"GET " + gh + "/pulls":                        []any{map[string]any{"number": 7}},
		"POST " + gh + "/pulls":                       map[string]any{"number": 8},
		"PATCH " + gh + "/pulls/8":                    map[string]any{"number": 8},
		"POST /api/graphql":                           json.RawMessage(pullAnswer),
		"POST " + gh + "/pulls/8/requested_reviewers": map[string]any{"number": 8},
		"POST " + gh + "/issues/8/comments":           map[string]any{"id": 6},
		"POST " + gh + "/issues/8/labels":             []any{},
		"DELETE " + gh + "/issues/8/labels/a%2Fb":     []any{},
		"PUT " + gh + "/pulls/8/merge":                map[string]any{"merged": true},
		"PUT " + gh + "/pulls/9/merge": func(*http.Request) (int, any) {
			return http.StatusMethodNotAllowed, map[string]any{"message": "Pull Request is not mergeable"}
		},
	})
	g := open(t, GitHub, base)
	if n, err := g.Find(ctx, "banda/x"); n != 7 || err != nil {
		t.Fatalf("Find = %d, %v", n, err)
	}
	if n, err := g.Create(ctx, New{Title: "T", Body: "B", Head: "banda/x", Base: "main", Draft: true}); n != 8 || err != nil {
		t.Fatalf("Create = %d, %v", n, err)
	}
	if p := f.posted["POST "+gh+"/pulls"]; p["head"] != "banda/x" || p["draft"] != true || p["body"] != "B" {
		t.Errorf("Create posted %v", p)
	}
	if f.auth[0] != "Bearer tok" {
		t.Errorf("Authorization %q", f.auth[0])
	}
	before := len(f.auth)
	pr, err := g.Get(ctx, 8)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(f.auth) - before; n != 1 {
		t.Errorf("%d requests for a pull request, want 1", n)
	}
	s := pr.Summary
	if s.State != bandav1.PullState_PULL_STATE_OPEN || s.Mergeable != bandav1.Mergeable_MERGEABLE_BLOCKED || s.Checks != bandav1.ChecksState_CHECKS_STATE_FAILING ||
		s.Review != bandav1.ReviewState_REVIEW_STATE_CHANGES_REQUESTED || s.Url != "https://x/pull/8" || s.Number != 8 {
		t.Errorf("summary %v", s)
	}
	// A re-run replaces the run before it.
	if len(pr.Checks) != 3 || pr.Checks[0].Status != "failure" || pr.Checks[1].State != bandav1.ChecksState_CHECKS_STATE_PENDING || pr.Checks[1].Status != "in_progress" ||
		pr.Checks[2].State != bandav1.ChecksState_CHECKS_STATE_PASSING || pr.Checks[2].Name != "deploy" {
		t.Errorf("checks %v", pr.Checks)
	}
	// bob's comment-only review keeps his change request; carol is still asked, a team isn't shown.
	var reviewers []string
	for _, r := range pr.Reviewers {
		reviewers = append(reviewers, r.Login+" "+strings.TrimPrefix(r.State.String(), "REVIEW_STATE_"))
	}
	if got := strings.Join(reviewers, ", "); got != "bob CHANGES_REQUESTED, robot[bot] COMMENTED, carol REQUESTED" {
		t.Errorf("reviewers %s", got)
	}
	// Oldest first, without the review that says nothing and the owner's unsent drafts.
	var comments []string
	for _, c := range pr.Comments {
		comments = append(comments, c.Id+":"+c.ReplyTo+":"+c.ThreadId)
	}
	if got := strings.Join(comments, " "); got != "C5:: R1:: L1::T1 L2:L1:T1 R4::" {
		t.Errorf("comments %s", got)
	}
	if c := pr.Comments[2]; c.Path != "a.go" || c.Line != 3 || !c.Resolved || c.DiffHunk != "@@" || c.Author != "bob" {
		t.Errorf("review comment %v", c)
	}
	if strings.Join(pr.MergeMethods, ",") != "squash,rebase" || pr.Labels[0] != "bug" || pr.Author != "alice" || pr.Additions != 5 {
		t.Errorf("methods %v, labels %v, author %q", pr.MergeMethods, pr.Labels, pr.Author)
	}
	if err := g.Update(ctx, pr, Edit{Title: ptr("New"), Draft: ptr(true), Reviewers: []string{"erin"}, AddLabels: []string{"ui"}, RemoveLabels: []string{"a/b"}}); err != nil {
		t.Fatal(err)
	}
	mutation := func() string { q, _ := f.posted["POST /api/graphql"]["query"].(string); return q }
	if p := f.posted["PATCH "+gh+"/pulls/8"]; !strings.Contains(mutation(), "convertPullRequestToDraft") || p["title"] != "New" || len(p) != 1 {
		t.Errorf("update posted %v", f.posted)
	}
	if err := g.Comment(ctx, 8, "top", ""); err != nil || f.posted["POST "+gh+"/issues/8/comments"]["body"] != "top" {
		t.Fatal(err)
	}
	if err := g.Comment(ctx, 8, "reply", "T1"); err != nil || !strings.Contains(mutation(), "addPullRequestReviewThreadReply") ||
		!maps.Equal(f.posted["POST /api/graphql"]["variables"].(map[string]any), map[string]any{"id": "T1", "body": "reply"}) {
		t.Fatalf("reply: %v %v", err, f.posted)
	}
	if err := g.Merge(ctx, 8, "squash"); err != nil || f.posted["PUT "+gh+"/pulls/8/merge"]["merge_method"] != "squash" {
		t.Fatalf("merge: %v %v", err, f.posted)
	}
	var fe *Error
	if err := g.Merge(ctx, 9, "squash"); !errors.As(err, &fe) || fe.Code != connect.CodeFailedPrecondition || !strings.Contains(fe.Msg, "not mergeable") {
		t.Errorf("merge refused: %v", err)
	}
}

// refusedAnswer is what GitHub sends an app without the actions permission for
// a private repository's pull request: the workflow runs are null, each with
// an error. The rest of the list is what other missing permissions do.
const refusedAnswer = `{"data": {"repository": {"squashMergeAllowed": true, "pullRequest": {"id": "PR_1", "title": "T", "state": "OPEN", "mergeStateStatus": "CLEAN",
	"mergedBy": null, "labels": null, "reviewRequests": {"nodes": [{"requestedReviewer": null}, null]}, "reviews": {"nodes": [null]},
	"comments": {"nodes": [null, {"id": "C5", "author": null, "body": "hi", "createdAt": "2026-01-01T09:00:00Z"}]}, "reviewThreads": {"nodes": []},
	"commits": {"nodes": [{"commit": {"statusCheckRollup": {"contexts": {"nodes": [
		{"name": "build", "status": "COMPLETED", "conclusion": "FAILURE", "startedAt": "2026-01-01T10:00:00Z", "checkSuite": {"id": "S1", "workflowRun": null}},
		{"name": "build", "status": "COMPLETED", "conclusion": "SUCCESS", "startedAt": "2026-01-01T10:01:00Z", "checkSuite": {"id": "S2", "workflowRun": null}},
		{"name": "test", "status": "COMPLETED", "conclusion": "FAILURE", "startedAt": "2026-01-01T10:00:00Z", "checkSuite": {"id": "S1", "workflowRun": null}},
		{"name": "test", "status": "COMPLETED", "conclusion": "SUCCESS", "startedAt": "2026-01-01T10:02:00Z", "checkSuite": {"id": "S1", "workflowRun": null}},
		null]}}}}]}}}},
	"errors": [
		{"type": "FORBIDDEN", "path": ["repository", "pullRequest", "commits", "nodes", 0, "commit", "statusCheckRollup", "contexts", "nodes", 0, "checkSuite", "workflowRun"], "message": "Resource not accessible by integration"},
		{"type": "FORBIDDEN", "path": ["repository", "pullRequest", "commits", "nodes", 0, "commit", "statusCheckRollup", "contexts", "nodes", 4], "message": "Resource not accessible by integration"}]}`

// What GitHub refuses within a pull request is missing from it, nothing more.
// Runs whose workflow it hides are told apart by their suite: a re-run (in the
// same one) replaces, another workflow's check of that name doesn't.
func TestGitHubRefusesFields(t *testing.T) {
	f, base := newFake(t, map[string]any{"POST /api/graphql": json.RawMessage(refusedAnswer)})
	g := open(t, GitHub, base)
	pr, err := g.Get(t.Context(), 1)
	if err != nil {
		t.Fatal(err)
	}
	var checks []string
	for _, c := range pr.Checks {
		checks = append(checks, c.Name+" "+c.Status)
	}
	if got := strings.Join(checks, ", "); got != "build failure, build success, test success" || pr.Summary.Checks != bandav1.ChecksState_CHECKS_STATE_FAILING {
		t.Errorf("checks %s: %v", got, pr.Summary.Checks)
	}
	if pr.Summary.Title != "T" || len(pr.Comments) != 1 || pr.Comments[0].Id != "C5" || len(pr.Reviewers)+len(pr.Labels) != 0 {
		t.Errorf("got %v", pr)
	}
	// A refused mutation did nothing, whatever data comes with it.
	f.routes["POST /api/graphql"] = json.RawMessage(`{"data": {"resolveReviewThread": null}, "errors": [{"type": "FORBIDDEN", "message": "Resource not accessible by integration"}]}`)
	if err := g.Resolve(t.Context(), 1, "T1", true); Status(err) != http.StatusForbidden {
		t.Errorf("a refused mutation: %v", err)
	}
}

// GraphQL refuses with a 200, REST with a status; GitHub says 403 for its
// rate limits too, which the poller has to tell apart to back off.
func TestGitHubErrors(t *testing.T) {
	for name, c := range map[string]struct {
		status       int
		header, body string
		want         connect.Code
		says         string
	}{
		"missing":       {200, "", `{"data":{"repository":{"pullRequest":null}},"errors":[{"type":"NOT_FOUND","message":"Could not resolve to a PullRequest with the number of 1."}]}`, connect.CodeNotFound, "no such pull request"},
		"graphql limit": {200, "", `{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded for user ID 1."}]}`, connect.CodeResourceExhausted, "rate limit"},
		// A limit or a failure that hides only a part is no pull request without that part: the next poll would tell it as news.
		"limit in part":    {200, "", `{"data":{"repository":{"pullRequest":{"id":"PR_1","reviews":null}}},"errors":[{"type":"FORBIDDEN","message":"Resource not accessible by integration"},{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}`, connect.CodeResourceExhausted, "rate limit"},
		"secondary":        {200, "", `{"data":{"repository":{"pullRequest":{"id":"PR_1"}}},"errors":[{"type":"FORBIDDEN","message":"You have exceeded a secondary rate limit."}]}`, connect.CodeResourceExhausted, "rate limit"},
		"broken part":      {200, "", `{"data":{"repository":{"pullRequest":{"id":"PR_1","reviews":null}}},"errors":[{"message":"Something went wrong while executing your query."}]}`, connect.CodeFailedPrecondition, "Something went wrong"},
		"refused":          {200, "", `{"data":{"repository":{"pullRequest":null}},"errors":[{"type":"FORBIDDEN","message":"Resource not accessible by integration"}]}`, connect.CodeFailedPrecondition, "not accessible by integration"},
		"nothing":          {200, "", `{"data":{"repository":null}}`, connect.CodeNotFound, "no such pull request"},
		"other":            {200, "", `{"errors":[{"type":"UNPROCESSABLE","message":"Nope"}]}`, connect.CodeFailedPrecondition, "GitHub: Nope"},
		"bad token":        {401, "", `{"message":"Bad credentials"}`, connect.CodeFailedPrecondition, "check GIT_TOKEN in Settings"},
		"primary limit":    {403, "X-RateLimit-Remaining", `{"message":"API rate limit exceeded"}`, connect.CodeResourceExhausted, "rate limit"},
		"forbidden":        {403, "", `{"message":"Resource protected by organization SAML enforcement."}`, connect.CodeFailedPrecondition, "SAML"},
		"an outage's page": {502, "", `<html>`, connect.CodeUnavailable, "GitHub answered 502"},
		"not JSON":         {200, "", `<html>`, connect.CodeUnavailable, "can't read"},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if c.header != "" {
				w.Header().Set(c.header, "0")
			}
			w.WriteHeader(c.status)
			w.Write([]byte(c.body))
		}))
		var fe *Error
		if _, err := open(t, GitHub, srv.URL).Get(context.Background(), 1); !errors.As(err, &fe) || fe.Code != c.want || !strings.Contains(fe.Msg, c.says) {
			t.Errorf("%s: %v", name, err)
		}
		srv.Close()
	}
	var fe *Error
	if _, err := open(t, GitHub, "http://127.0.0.1:1").Get(context.Background(), 1); !errors.As(err, &fe) || fe.Code != connect.CodeUnavailable || strings.Contains(fe.Msg, "127.0.0.1") {
		t.Errorf("unreachable: %v", err)
	}
}

const gl = "/api/v4/projects/o%2Fr"

func TestGitLab(t *testing.T) {
	ctx := context.Background()
	f, base := newFake(t, map[string]any{
		"GET " + gl + "/merge_requests":  []any{map[string]any{"iid": 4}},
		"POST " + gl + "/merge_requests": map[string]any{"iid": 5},
		"GET " + gl + "/merge_requests/5": map[string]any{"iid": 5, "title": "Draft: T", "state": "opened", "draft": true, "web_url": "https://gl/mr/5",
			"detailed_merge_status": "not_approved", "author": map[string]any{"username": "alice"}, "sha": "abc", "changes_count": "3",
			"source_branch": "banda/x", "target_branch": "main", "labels": []any{"ui"}, "head_pipeline": map[string]any{"id": 77},
			"reviewers": []any{map[string]any{"id": 1, "username": "bob"}, map[string]any{"id": 2, "username": "carol"}}},
		"GET " + gl + "/pipelines/77/jobs": []any{
			map[string]any{"name": "test", "stage": "test", "status": "running"},
			map[string]any{"name": "build", "stage": "build", "status": "success"}},
		"GET " + gl + "/merge_requests/5/approvals": map[string]any{"approved_by": []any{map[string]any{"user": map[string]any{"username": "bob"}}}},
		"GET " + gl + "/merge_requests/5/reviewers": []any{
			map[string]any{"user": map[string]any{"username": "bob"}, "state": "approved"},
			map[string]any{"user": map[string]any{"username": "carol"}, "state": "requested_changes"}},
		"GET " + gl + "/merge_requests/5/discussions": []any{
			map[string]any{"id": "d1", "individual_note": true, "notes": []any{map[string]any{"id": 1, "body": "hi", "author": map[string]any{"username": "dan"}}}},
			map[string]any{"id": "d2", "individual_note": false, "notes": []any{
				map[string]any{"id": 2, "body": "here", "author": map[string]any{"username": "bob"}, "position": map[string]any{"new_path": "a.go", "new_line": 3},
					"resolvable": true, "resolved": true},
				map[string]any{"id": 3, "body": "ok", "author": map[string]any{"username": "alice"}},
				map[string]any{"id": 4, "body": "changed the description", "system": true}}}},
		"PUT " + gl + "/merge_requests/5":                       map[string]any{"iid": 5},
		"PUT " + gl + "/merge_requests/5/discussions/d2":        map[string]any{"id": "d2"},
		"GET " + gl + "/members/all":                            []any{map[string]any{"username": "bob"}},
		"GET " + gl + "/labels":                                 []any{map[string]any{"name": "ui"}},
		"GET /api/v4/users":                                     []any{map[string]any{"id": 9, "username": "erin"}},
		"POST " + gl + "/merge_requests/5/notes":                map[string]any{"id": 6},
		"POST " + gl + "/merge_requests/5/discussions/d2/notes": map[string]any{"id": 5},
		"PUT " + gl + "/merge_requests/5/merge":                 map[string]any{"iid": 5},
		"PUT " + gl + "/merge_requests/6/merge": func(*http.Request) (int, any) {
			return http.StatusMethodNotAllowed, map[string]any{"message": "405 Method Not Allowed"}
		},
		"PUT " + gl + "/merge_requests/7/merge": func(*http.Request) (int, any) {
			return http.StatusConflict, map[string]any{"message": []any{"Another open merge request already exists"}}
		},
		"PUT " + gl + "/merge_requests/8/merge": func(*http.Request) (int, any) {
			return http.StatusForbidden, map[string]any{"error": "insufficient_scope", "error_description": "The request requires higher privileges.", "scope": "api read_api"}
		},
	})
	g := open(t, GitLab, base)
	if n, err := g.Find(ctx, "banda/x"); n != 4 || err != nil {
		t.Fatalf("Find = %d, %v", n, err)
	}
	if n, err := g.Create(ctx, New{Title: "T", Body: "B", Head: "banda/x", Base: "main", Draft: true}); n != 5 || err != nil {
		t.Fatalf("Create = %d, %v", n, err)
	}
	if p := f.posted["POST "+gl+"/merge_requests"]; p["title"] != "Draft: T" || p["source_branch"] != "banda/x" {
		t.Errorf("Create posted %v", p)
	}
	pr, err := g.Get(ctx, 5)
	if err != nil {
		t.Fatal(err)
	}
	s := pr.Summary
	if s.State != bandav1.PullState_PULL_STATE_DRAFT || s.Mergeable != bandav1.Mergeable_MERGEABLE_BLOCKED || pr.MergeDetail != "Not approved yet" ||
		s.Checks != bandav1.ChecksState_CHECKS_STATE_PENDING || s.Review != bandav1.ReviewState_REVIEW_STATE_CHANGES_REQUESTED || pr.ChangedFiles != 3 {
		t.Errorf("summary %v, detail %q", s, pr.MergeDetail)
	}
	if pr.Checks[0].Name != "build / build" || len(pr.Reviewers) != 2 || pr.Reviewers[1].Login != "carol" ||
		pr.Reviewers[1].State != bandav1.ReviewState_REVIEW_STATE_CHANGES_REQUESTED {
		t.Errorf("checks %v, reviewers %v", pr.Checks, pr.Reviewers)
	}
	if len(pr.Comments) != 3 || pr.Comments[1].Path != "a.go" || pr.Comments[2].ReplyTo != "2" || pr.Comments[0].ReplyTo != "" {
		t.Errorf("comments %v", pr.Comments)
	}
	if c := pr.Comments[1]; c.ThreadId != "d2" || !c.Resolved || pr.Comments[2].ThreadId != "d2" || pr.Comments[0].ThreadId != "" {
		t.Errorf("review thread %v", pr.Comments)
	}
	if err := g.Update(ctx, pr, Edit{Draft: ptr(false), Reviewers: []string{"erin"}, AddLabels: []string{"a", "b"}, RemoveLabels: []string{"ui"}}); err != nil {
		t.Fatal(err)
	}
	if p := f.posted["PUT "+gl+"/merge_requests/5"]; p["title"] != "T" || len(p["reviewer_ids"].([]any)) != 3 || p["add_labels"] != "a,b" || p["remove_labels"] != "ui" {
		t.Errorf("update posted %v", p)
	}
	if err := g.Resolve(ctx, 5, "d2", false); err != nil || f.posted["PUT "+gl+"/merge_requests/5/discussions/d2"]["resolved"] != false {
		t.Errorf("resolve: %v %v", err, f.posted)
	}
	if c, err := g.Choices(ctx); err != nil || c.Reviewers[0] != "bob" || c.Labels[0] != "ui" {
		t.Errorf("choices %v, %v", c, err)
	}
	if err := g.Comment(ctx, 5, "reply", "d2"); err != nil || f.posted["POST "+gl+"/merge_requests/5/discussions/d2/notes"]["body"] != "reply" {
		t.Fatalf("reply: %v", err)
	}
	if err := g.Comment(ctx, 5, "top", ""); err != nil || f.posted["POST "+gl+"/merge_requests/5/notes"]["body"] != "top" { // a note, not a thread to resolve
		t.Fatalf("comment: %v", err)
	}
	if err := g.Merge(ctx, 5, "squash"); err != nil || f.posted["PUT "+gl+"/merge_requests/5/merge"]["squash"] != true {
		t.Fatalf("merge: %v", err)
	}
	var fe *Error
	if err := g.Merge(ctx, 6, "merge"); !errors.As(err, &fe) || fe.Code != connect.CodeFailedPrecondition || fe.Msg != "GitLab won't merge this yet: see what blocks it above" {
		t.Errorf("merge refused: %v", err)
	}
	if err := g.Merge(ctx, 7, "merge"); !errors.As(err, &fe) || fe.Msg != "GitLab: Another open merge request already exists" {
		t.Errorf("message unwrapped: %v", err)
	}
	if err := g.Merge(ctx, 8, "merge"); !errors.As(err, &fe) || fe.Msg != "GitLab doesn't let this token do that: it needs the api scope" {
		t.Errorf("scope: %v", err)
	}
	if f.auth[0] != "Bearer tok" { // OAuth tokens only work this way; personal ones work either way
		t.Errorf("Authorization %q", f.auth[0])
	}
}

// A token's repositories: a user's, searched on GitHub among theirs and their
// organizations'; those reached through a GitHub App's installations, filtered
// here; a GitLab user's projects.
func TestRepos(t *testing.T) {
	var searched, glSearch string
	_, base := newFake(t, map[string]any{
		"GET /api/v3/user/repos": []any{map[string]any{"full_name": "o/r", "description": "d", "owner": map[string]any{"login": "o"}}},
		"GET /api/v3/user":       map[string]any{"login": "me"},
		"GET /api/v3/search/repositories": func(r *http.Request) (int, any) {
			searched = r.URL.Query().Get("q")
			return 200, map[string]any{"items": []any{map[string]any{"full_name": "o/old", "description": nil}}}
		},
		"GET /api/v3/user/installations":                map[string]any{"installations": []any{map[string]any{"id": 1}, map[string]any{"id": 2}}},
		"GET /api/v3/user/installations/1/repositories": map[string]any{"repositories": []any{map[string]any{"full_name": "a/one"}}},
		"GET /api/v3/user/installations/2/repositories": map[string]any{"repositories": []any{map[string]any{"full_name": "b/Two"}, map[string]any{"full_name": "b/three"}}},
		"GET /api/v4/projects": func(r *http.Request) (int, any) {
			glSearch = r.URL.Query().Get("search")
			return 200, []any{map[string]any{"path_with_namespace": "g/sub/p"}}
		},
	})
	for _, c := range []struct {
		kind, host string
		app        bool
		query      string
		want       string
	}{
		{GitHub, "ghe.corp", false, "", "https://ghe.corp/o/r.git d"}, {GitHub, "ghe.corp", false, "old", "https://ghe.corp/o/old.git "},
		{GitHub, "github.com", true, "", "https://github.com/a/one.git , https://github.com/b/Two.git , https://github.com/b/three.git "},
		{GitHub, "github.com", true, "tw", "https://github.com/b/Two.git "},
		{GitLab, "gitlab.com", false, "p", "https://gitlab.com/g/sub/p.git "},
	} {
		repos, err := Config{TestURL: base}.Open(Repo{Kind: c.kind, Host: c.host}, Token{Value: "tok", App: c.app}).Repos(context.Background(), c.query)
		var got []string
		for _, r := range repos {
			got = append(got, r.Url+" "+r.Description)
		}
		if err != nil || strings.Join(got, ", ") != c.want {
			t.Errorf("%+v: %v, %v", c, got, err)
		}
	}
	if searched != "old in:name fork:true user:me user:o" || glSearch != "p" {
		t.Errorf("searched GitHub for %q, GitLab for %q", searched, glSearch)
	}
}

func ptr[T any](v T) *T { return &v }
