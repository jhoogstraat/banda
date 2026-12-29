package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

func TestPushBlocked(t *testing.T) {
	t.Setenv("GIT_TOKEN", "")
	refused := connect.NewError(connect.CodeFailedPrecondition, "connect GitHub in Settings, so Banda can push as you")
	ask := askCredential
	askCredential = func(context.Context) (*bandav1.GitCredentialResponse, error) { return nil, refused }
	t.Cleanup(func() { askCredential = ask })
	const noToken = "an https remote needs a GIT_TOKEN secret"
	for url, want := range map[string]string{
		"https://github.com/o/r.git":   refused.Message(),
		"git@github.com:o/r.git":       noToken,
		"ssh://git@host/o/r.git":       noToken,
		"file:///opt/e2e/setup-bg.git": "",
		"git://e2e-git/push.git":       "",
		"/tmp/origin.git":              "",
	} {
		if got := pushBlocked(context.Background(), url); got != want {
			t.Errorf("%s: got %q, want %q", url, got, want)
		}
	}
	askCredential = func(context.Context) (*bandav1.GitCredentialResponse, error) {
		return &bandav1.GitCredentialResponse{}, nil
	}
	if got := pushBlocked(context.Background(), "https://github.com/o/r.git"); got != "" {
		t.Errorf("https with a credential from the API: %q", got)
	}
	askCredential = func(context.Context) (*bandav1.GitCredentialResponse, error) { return nil, refused }
	t.Setenv("GIT_TOKEN", "x")
	if got := pushBlocked(context.Background(), "https://github.com/o/r.git"); got != "" {
		t.Errorf("https with GIT_TOKEN: %q", got)
	}
}

func TestRefused(t *testing.T) {
	for out, want := range map[string]bool{
		"remote: Permission to o/r.git denied to ana.\nfatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 403": true,
		"fatal: remote error: access denied or repository not exported: /readonly.git":                                                               true,
		"fatal: could not read Username for 'https://github.com': terminal prompts disabled":                                                         true,
		" ! [remote rejected] banda/x -> banda/x (push to a read-only mirror)":                                                                       true,
		"fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com":                                                  false,
		"FAIL permissions.test.ts: access denied for bob\nError: permission denied\nerror: failed to push some refs to 'https://github.com/o/r.git'": false, // a pre-push hook
	} {
		if refused.MatchString(out) != want {
			t.Errorf("refused(%q) = %v", out, !want)
		}
	}
}

// checkoutOf makes an origin with one commit on main and a checkout of it on
// branch banda/x, and points the runner at that. git runs git in the checkout.
func checkoutOf(t *testing.T) (origin string, git func(args ...string) string) {
	t.Helper()
	for k, v := range map[string]string{"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t",
		"GIT_CONFIG_GLOBAL": os.DevNull, "TMPDIR": t.TempDir()} {
		t.Setenv(k, v)
	}
	dir := t.TempDir()
	origin = filepath.Join(dir, "origin.git")
	oldWork, oldBase, oldRepo := work, base, repoURL
	t.Cleanup(func() { work, base, repoURL = oldWork, oldBase, oldRepo })
	work, base, repoURL = filepath.Join(dir, "work"), "origin/main", origin
	t.Setenv("BANDA_REPO_URL", origin)
	t.Setenv("BANDA_BRANCH", "banda/x")
	git = func(args ...string) string {
		t.Helper()
		out, err := exec.Command("git", append([]string{"-C", work}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	os.Mkdir(work, 0o755)
	git("init", "-q", "--bare", "-b", "main", origin)
	git("clone", "-q", origin, ".")
	write(t, "a", "a")
	git("add", "-A")
	git("commit", "-qm", "base")
	git("push", "-q", "origin", "HEAD:main")
	git("fetch", "-q")
	git("switch", "-q", "-c", "banda/x")
	return origin, git
}

func write(t *testing.T, name, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(work, name), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestPushBranch(t *testing.T) {
	origin, git := checkoutOf(t)
	expect := func(what string, turnEnd bool, want bandav1.AutoPushState) {
		t.Helper()
		if r := pushBranch(context.Background(), turnEnd); r.State != want {
			t.Fatalf("%s: %v %s", what, r.State, r.Detail)
		}
	}
	write(t, "b", "b")
	expect("uncommitted file", true, bandav1.AutoPushState_AUTO_PUSH_STATE_UNPUSHED)
	git("add", "b")
	git("commit", "-qm", "b")
	expect("the same file committed", true, bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED)
	git("--git-dir", origin, "rev-parse", "--verify", "refs/heads/banda/x")

	// Merged and deleted on the forge: a turn that commits nothing doesn't bring it back, the Push button does.
	git("--git-dir", origin, "branch", "-D", "banda/x")
	expect("nothing new", true, bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED)
	if out := git("--git-dir", origin, "branch", "--list", "banda/x"); out != "" {
		t.Fatalf("the deleted branch is back: %s", out)
	}
	expect("asked to push", false, bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED)
	git("--git-dir", origin, "rev-parse", "--verify", "refs/heads/banda/x")

	t.Setenv("BANDA_REPO_URL", "https://example.com/o/r.git")
	t.Setenv("GIT_TOKEN", "")
	expect("https without a token", true, bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE)
}

func TestDiff(t *testing.T) {
	origin, git := checkoutOf(t)
	files := func(want ...string) {
		t.Helper()
		out, err := diff(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, l := range strings.Split(out, "\n") {
			if f, ok := strings.CutPrefix(l, "diff --git a/"); ok {
				got = append(got, strings.Fields(f)[0])
			}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("diff of %v, want %v:\n%s", got, want, out)
		}
	}
	files()
	write(t, "committed", "x")
	git("add", "-A")
	git("commit", "-qm", "x")
	write(t, "staged", "x")
	git("add", "staged")
	write(t, "untracked", "x")
	write(t, "a", "b") // the size it had: only its time tells
	files("a", "committed", "staged", "untracked")
	if got := git("status", "--porcelain"); got != "M a\nA  staged\n?? untracked" {
		t.Errorf("the agent's index changed: %q", got)
	}

	// The base branch moves on and the agent fetches: others' work is no change of this branch.
	other := filepath.Join(t.TempDir(), "other")
	git("clone", "-q", origin, other)
	os.WriteFile(filepath.Join(other, "upstream"), []byte("x"), 0o644)
	git("-C", other, "add", "-A")
	git("-C", other, "commit", "-qm", "upstream")
	git("-C", other, "push", "-q", "origin", "main")
	git("fetch", "-q")
	files("a", "committed", "staged", "untracked")

	// While a merge conflict waits, too.
	git("commit", "-qam", "all")
	git("switch", "-q", "-c", "side", "HEAD~1")
	write(t, "a", "c")
	git("commit", "-qam", "side")
	exec.Command("git", "-C", work, "merge", "-q", "banda/x").Run()
	if git("ls-files", "--unmerged") == "" {
		t.Fatal("no conflict to test with")
	}
	files("a", "committed", "staged", "untracked")

	// git failing is no diff: the last one stays.
	os.WriteFile(filepath.Join(work, ".git", "index"), []byte("broken"), 0o644)
	if out, err := diff(context.Background()); err == nil {
		t.Errorf("a broken repository: %q", out)
	}
}
