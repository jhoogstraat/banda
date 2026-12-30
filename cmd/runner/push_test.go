package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

func TestPushFailed(t *testing.T) {
	const out = "Banda: connect GitHub in Settings, so Banda can push as you\nfatal: could not read Username for 'https://github.com': terminal prompts disabled"
	t.Setenv("GIT_TOKEN", "")
	if p := pushFailed(out, "https://github.com/o/r.git"); p.State != bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE ||
		p.Detail != "origin can't be pushed to, so this thread's work only lives in its environment: connect GitHub in Settings, so Banda can push as you." {
		t.Errorf("without a credential: %v", p)
	}
	t.Setenv("GIT_TOKEN", "x") // git tried it next
	if p := pushFailed(out, "https://github.com/o/r.git"); p.State != bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE || p.Detail != "Push failed: "+out {
		t.Errorf("with GIT_TOKEN: %v", p)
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

var (
	checkoutTemplateOnce sync.Once
	checkoutTemplateDir  string
	checkoutTemplateErr  error
)

// checkoutOf makes an origin with one commit on main and a checkout of it on
// branch banda/x, and points the runner at that. git runs git in the checkout.
func checkoutOf(t *testing.T) (origin string, git func(args ...string) string) {
	t.Helper()
	for k, v := range map[string]string{"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t",
		"HOME": t.TempDir(), "TMPDIR": t.TempDir()} {
		t.Setenv(k, v)
	}
	checkoutTemplateOnce.Do(func() {
		checkoutTemplateDir, checkoutTemplateErr = os.MkdirTemp(runnerTestHome, "checkout-tpl-")
		if checkoutTemplateErr != nil {
			return
		}
		tplOrigin := filepath.Join(checkoutTemplateDir, "origin.git")
		tplWork := filepath.Join(checkoutTemplateDir, "work")
		if err := os.Mkdir(tplWork, 0o755); err != nil {
			checkoutTemplateErr = err
			return
		}
		for _, args := range [][]string{
			{"init", "-q", "--bare", "-b", "main", tplOrigin},
			{"clone", "-q", tplOrigin, "."},
		} {
			if out, err := exec.Command("git", append([]string{"-C", tplWork}, args...)...).CombinedOutput(); err != nil {
				checkoutTemplateErr = os.ErrInvalid
				t.Fatalf("template git %v: %v: %s", args, err, out)
			}
		}
		if err := os.WriteFile(filepath.Join(tplWork, "a"), []byte("a"), 0o644); err != nil {
			checkoutTemplateErr = err
			return
		}
		for _, args := range [][]string{
			{"add", "-A"},
			{"commit", "-qm", "base"},
			{"push", "-q", "origin", "HEAD:main"},
			{"fetch", "-q"},
			{"switch", "-q", "-c", "banda/x"},
		} {
			if out, err := exec.Command("git", append([]string{"-C", tplWork}, args...)...).CombinedOutput(); err != nil {
				checkoutTemplateErr = err
				t.Fatalf("template git %v: %v: %s", args, err, out)
			}
		}
	})
	if checkoutTemplateErr != nil {
		t.Fatalf("checkout template: %v", checkoutTemplateErr)
	}
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(checkoutTemplateDir)); err != nil {
		t.Fatalf("copy checkout template: %v", err)
	}
	origin = filepath.Join(dir, "origin.git")
	oldWork, oldBase, oldRepo := work, base, repoURL
	t.Cleanup(func() { work, base, repoURL = oldWork, oldBase, oldRepo })
	work, base, repoURL = filepath.Join(dir, "work"), "origin/main", origin
	cfgPath := filepath.Join(work, ".git", "config")
	cfgBytes, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	oldOrigin := filepath.Join(checkoutTemplateDir, "origin.git")
	if err := os.WriteFile(cfgPath, []byte(strings.ReplaceAll(string(cfgBytes), oldOrigin, origin)), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("BANDA_REPO_URL", origin)
	t.Setenv("BANDA_BRANCH", "banda/x")
	t.Setenv("BANDA_BASE_BRANCH", "main")
	git = func(args ...string) string {
		t.Helper()
		out, err := exec.Command("git", append([]string{"-C", work}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	return origin, git
}

func write(t *testing.T, name, content string) {
	t.Helper()
	file := filepath.Join(work, name)
	os.MkdirAll(filepath.Dir(file), 0o755)
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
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

	// It leaves the index to the agent and the owner, whose git add fails while another git writes it.
	index := func() string {
		b, err := os.ReadFile(filepath.Join(work, ".git", "index"))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	was := index()
	os.Chtimes(filepath.Join(work, "a"), time.Now(), time.Now().Add(-time.Hour)) // the index says otherwise
	expect("a file touched", true, bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED)
	if index() != was {
		t.Error("it wrote the index")
	}

	t.Setenv("BANDA_REPO_URL", "git@github.com:o/r.git")
	expect("an SSH remote", true, bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE)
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
