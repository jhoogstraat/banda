package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// refused: the remote turned the push down for good, not just this once. Only
// git's and the remote's lines say so: a pre-push hook prints anything.
var refused = regexp.MustCompile(`(?m)^(?:fatal|error|remote|ERROR| ! \[).*(?i:\b403\b|permission|denied|authentication failed|could not read username|read-only|not allowed)`)

// pusher pushes the thread branch and reports where the work lives, when
// that changed.
type pusher struct {
	mu     sync.Mutex
	last   *bandav1.AutoPush
	report func(*bandav1.Event) error
}

// push pushes the branch, reports the result and returns it. Without a
// repository it only answers that the work lives here: the chat needn't say
// so on every suspend.
func (p *pusher) push(ctx context.Context, turnEnd bool) *bandav1.AutoPush {
	if repoURL == "" {
		return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	r := pushBranch(ctx, turnEnd)
	if p.last == nil || p.last.State != r.State || p.last.Detail != r.Detail {
		p.last = r
		p.report(&bandav1.Event{Kind: &bandav1.Event_AutoPush{AutoPush: r}})
	}
	return r
}

// pushBranch pushes the thread branch. At a turn's end only if it has commits
// that origin didn't take yet: one deleted there after its merge stays deleted.
func pushBranch(ctx context.Context, turnEnd bool) *bandav1.AutoPush {
	branch := os.Getenv("BANDA_BRANCH")
	if why := pushBlocked(ctx, os.Getenv("BANDA_REPO_URL")); why != "" {
		return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE,
			Detail: "origin can't be pushed to, so this thread's work only lives in its environment: " + why + "."}
	}
	git := func(args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = work
		cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
		out, err := cmd.CombinedOutput()
		return strings.TrimSpace(string(out)), err
	}
	local, _ := git("rev-parse", "--verify", "--quiet", "refs/heads/"+branch)
	pushed, _ := git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/"+branch)
	if turnEnd && local != "" && local == pushed {
		// nothing new
	} else if out, err := git("push", "-u", "origin", branch); err != nil {
		state := bandav1.AutoPushState_AUTO_PUSH_STATE_UNPUSHED
		if refused.MatchString(strings.ReplaceAll(out, os.Getenv("BANDA_REPO_URL"), "")) {
			state = bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE
		}
		return &bandav1.AutoPush{State: state, Detail: "Push failed: " + out}
	}
	if out, _ := git("status", "--porcelain"); out != "" {
		return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_UNPUSHED, BranchPushed: true,
			Detail: fmt.Sprintf("Pushed `%s` to origin. Uncommitted changes only live in this environment; ask the agent to commit them.", branch)}
	}
	return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED, BranchPushed: true, Detail: fmt.Sprintf("Pushed `%s` to origin.", branch)}
}

// manualPush is the Push button: it also reports the result as a notice.
func (p *pusher) manualPush(ctx context.Context, notice func(string) error) {
	r := p.push(ctx, false)
	text := r.Detail
	if !strings.HasPrefix(text, "Push") {
		text = "Push failed: " + text
	}
	notice(text)
}

// diff returns the branch's changes since it left its base, untracked files
// included, using a throwaway index so the agent's own index is untouched.
func diff(ctx context.Context) (string, error) {
	const max = 1 << 20
	tmp := filepath.Join(os.TempDir(), "banda-index")
	git := func(args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = work
		cmd.Env = append(os.Environ(), "GIT_INDEX_FILE="+tmp)
		out, err := cmd.Output()
		if ee := new(exec.ExitError); errors.As(err, &ee) {
			err = fmt.Errorf("git %s: %w: %s", args[0], err, ee.Stderr)
		}
		return string(out), err
	}
	if err := copyIndex(filepath.Join(work, ".git", "index"), tmp); err != nil {
		return "", err
	}
	if _, err := git("add", "-A"); err != nil {
		return "", err
	}
	from, err := git("merge-base", "HEAD", base) // base itself moves on when the agent fetches
	if err != nil {
		from = base // no common history
	}
	out, err := git("diff", "--cached", strings.TrimSpace(from))
	if len(out) > max {
		out = out[:max] + "\n… diff truncated at 1 MiB"
	}
	return out, err // clean makes it valid UTF-8
}

// copyIndex copies git's index with its time. It knows the files' sizes and
// times, without which git add reads every file of the checkout; and by its own
// time git tells which it must read all the same, changed right after it was
// written.
func copyIndex(from, to string) error {
	fi, err := os.Stat(from)            // before reading it: a time too old only costs reading more files
	if errors.Is(err, fs.ErrNotExist) { // nothing was ever added
		return os.RemoveAll(to)
	} else if err != nil {
		return err
	}
	b, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	if err := os.WriteFile(to, b, 0o600); err != nil {
		return err
	}
	return os.Chtimes(to, fi.ModTime(), fi.ModTime())
}
