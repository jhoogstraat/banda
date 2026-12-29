package api

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// Every teammate sees a thread's repository URL, so it can't carry a token.
// Only plain git URLs: no transports that run commands, no options for git.
func TestCheckRepoURL(t *testing.T) {
	for repo, ok := range map[string]bool{
		"https://github.com/acme/app.git":                    true,
		"git@github.com:acme/app.git":                        true,
		"ssh://git@github.com/acme/app.git":                  true,
		"git://git-daemon/repo":                              true,
		"https://x-access-token:ghp_abc@github.com/acme/app": false,
		"https://ghp_abc@github.com/acme/app":                false,
		"http://user:pw@git.local/app":                       false,
		"file:///opt/e2e/plain.git":                          true,
		"ext::sh -c touch% /tmp/pwned":                       false,
		"--upload-pack=touch /tmp/pwned":                     false,
		"-oProxyCommand=x@host:path":                         false,
		"git@-oProxyCommand=x:path":                          false,
		"git@-oProxyCommand:path":                            false,
		"fd::17":                                             false,
		"https::example.com/a.git":                           false,
		"https:///a.git":                                     false,
		"ftp://example.com/a.git":                            false,
		"https://example.com/a.git\n--upload-pack=x":         false,
		"git@github.com:acme/app.git\n-x":                    false,
		"https://github.com/acme/app$(id).git":               false,
		"https://github.com/acme/a'b.git":                    false,
		"https://github.com/acme/a b.git":                    false,
		"ssh://git@github.com/acme/app`id`":                  false,
		"https://github.com/~acme/app.git":                   true,
	} {
		if err := checkRepoURL(repo); (err == nil) != ok {
			t.Errorf("checkRepoURL(%q) = %v", repo, err)
		}
	}
}

// Clients see known errors with their code and nothing of anything else.
func TestPublicError(t *testing.T) {
	ctx := context.Background()
	for err, want := range map[error]connect.Code{
		fmt.Errorf("get: %w", store.ErrNotFound):               connect.CodeNotFound,
		thread.ErrForbidden:                                    connect.CodePermissionDenied,
		connect.NewError(connect.CodeInvalidArgument, "bad"):   connect.CodeInvalidArgument,
		errors.New(`ERROR: relation "threads" does not exist`): connect.CodeInternal,
		fmt.Errorf("query: %w", context.Canceled):              connect.CodeCanceled,
	} {
		got := publicError(ctx, "/test", err)
		if connect.CodeOf(got) != want || want == connect.CodeInternal && strings.Contains(got.Error(), "relation") {
			t.Errorf("publicError(%v) = %v, want %v", err, got, want)
		}
	}
}

func TestPullRequestURL(t *testing.T) {
	pushed := bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED.String()
	for repo, want := range map[string]string{
		"https://github.com/o/r":       "https://github.com/o/r/compare/main...banda/x?expand=1",
		"https://github.com/o/r.git":   "https://github.com/o/r/compare/main...banda/x?expand=1",
		"git@github.com:o/r.git":       "https://github.com/o/r/compare/main...banda/x?expand=1",
		"https://github.com/o/r.git/":  "https://github.com/o/r/compare/main...banda/x?expand=1",
		"https://gitlab.com/g/o/r.git": "https://gitlab.com/g/o/r/-/merge_requests/new?merge_request%5Bsource_branch%5D=banda%2Fx&merge_request%5Btarget_branch%5D=main",
		"/tmp/origin.git":              "",
	} {
		if got := pullRequestURL(store.Thread{RepoURL: repo, BaseBranch: "main", Branch: "banda/x", AutoPush: pushed}); got != want {
			t.Errorf("%s: got %q, want %q", repo, got, want)
		}
	}
	if got := pullRequestURL(store.Thread{RepoURL: "https://github.com/o/r"}); got != "" {
		t.Errorf("not pushed: got %q", got)
	}
}

// Only an environment suspended with all its work on origin, in a thread with
// a repository, is deleted: some time after its owner settled it or without activity.
func TestDeleteAt(t *testing.T) {
	now := time.Now()
	s := &Service{DeleteIdleAfter: time.Hour, DeleteSettledAfter: time.Minute}
	idle := store.Thread{Status: thread.Suspended, EnvPushed: true, RepoURL: "git://x/r.git", UpdatedAt: now.Add(-2 * time.Hour)}
	if at := s.deleteAt(idle, nil, now); at == nil || !at.Equal(now) {
		t.Errorf("an idle pushed environment goes now, not at %v", at)
	}
	if at := s.deleteAt(idle, &now, now); at == nil || !at.Equal(now.Add(time.Minute)) {
		t.Errorf("a settled one goes later: %v", at)
	}
	for name, change := range map[string]func(*store.Thread){
		"unpushed":      func(t *store.Thread) { t.EnvPushed = false },
		"no repository": func(t *store.Thread) { t.RepoURL = "" },
		"running":       func(t *store.Thread) { t.Status = thread.AwaitingInput },
	} {
		th := idle
		change(&th)
		if at := s.deleteAt(th, &now, now); at != nil {
			t.Errorf("%s: deleted at %v", name, at)
		}
	}
	idle.UpdatedAt = now.Add(-30 * time.Minute)
	if at := s.deleteAt(idle, nil, now); at != nil {
		t.Errorf("recent: deleted at %v", at)
	}
	idle.UpdatedAt, s.DeleteIdleAfter = time.Time{}, 0
	if s.deleteAt(idle, nil, now) != nil {
		t.Error("DELETE_IDLE_AFTER=0 deletes nothing")
	}
}
