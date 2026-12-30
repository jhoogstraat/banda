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

	"google.golang.org/protobuf/proto"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// refusal is the line gitCredential leaves in git's output.
var refusal = regexp.MustCompile(`(?m)^Banda: (.*)$`)

// refused: the remote turned the push down for good, not just this once. Only
// git's and the remote's lines say so: a pre-push hook prints anything.
var refused = regexp.MustCompile(`(?m)^(?:fatal|error|remote|ERROR| ! \[).*(?i:\b403\b|permission|denied|authentication failed|could not read username|read-only|not allowed)`)

// push pushes the thread branch and returns where its work lives, which it
// reports when that changed. Without a repository it only answers that the work
// lives here: the chat needn't say so on every suspend.
func (r *runner) push(ctx context.Context, turnEnd bool) *bandav1.AutoPush {
	if repoURL == "" {
		return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE}
	}
	r.pushMu.Lock()
	defer r.pushMu.Unlock()
	now := pushBranch(ctx, turnEnd)
	if !proto.Equal(now, r.lastPush) {
		r.lastPush = now
		r.event(event(now))
	}
	return now
}

// pushBranch pushes the thread branch. At a turn's end only if it has commits
// that origin didn't take yet: one deleted there after its merge stays deleted.
func pushBranch(ctx context.Context, turnEnd bool) *bandav1.AutoPush {
	branch, repo := os.Getenv("BANDA_BRANCH"), os.Getenv("BANDA_REPO_URL")
	if strings.HasPrefix(repo, "git@") || strings.HasPrefix(repo, "ssh:") { // no SSH keys in the sandbox
		return unpushable("an https remote needs a GIT_TOKEN secret")
	}
	git := func(args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = work
		// Without the lock status takes to refresh the index: a git add of the agent or the owner would fail on it.
		cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0")
		out, err := cmd.CombinedOutput()
		return strings.TrimSpace(string(out)), err
	}
	local, pushed := tips(ctx, branch)
	if turnEnd && local != "" && local == pushed {
		// nothing new
	} else if out, err := git("push", "-u", "origin", branch); err != nil {
		return pushFailed(out, repo)
	}
	if out, _ := git("status", "--porcelain"); out != "" {
		return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_UNPUSHED, BranchPushed: true,
			Detail: fmt.Sprintf("Pushed `%s` to origin. Uncommitted changes only live in this environment; ask the agent to commit them.", branch)}
	}
	return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED, BranchPushed: true, Detail: fmt.Sprintf("Pushed `%s` to origin.", branch)}
}

// pushFailed is what git push's output says about origin.
func pushFailed(out, repo string) *bandav1.AutoPush {
	// Why the API gave git no credential (gitCredential), unless git had the owner's own.
	if why := refusal.FindStringSubmatch(out); why != nil && os.Getenv("GIT_TOKEN") == "" {
		return unpushable(why[1])
	}
	state := bandav1.AutoPushState_AUTO_PUSH_STATE_UNPUSHED
	if refused.MatchString(strings.ReplaceAll(out, repo, "")) {
		state = bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE
	}
	return &bandav1.AutoPush{State: state, Detail: "Push failed: " + out}
}

func unpushable(why string) *bandav1.AutoPush {
	return &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_UNAVAILABLE,
		Detail: "origin can't be pushed to, so this thread's work only lives in its environment: " + why + "."}
}

// pushNotice answers the Push button.
func pushNotice(p *bandav1.AutoPush) string {
	if strings.HasPrefix(p.Detail, "Push") {
		return p.Detail
	}
	return "Push failed: " + p.Detail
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
	out, err := git("diff", "--cached", "--merge-base", base) // base itself moves on when the agent fetches
	if err != nil {                                           // it has several merge bases, or none
		from, err2 := git("merge-base", "HEAD", base)
		if err2 != nil {
			from = base // no common history
		}
		out, err = git("diff", "--cached", strings.TrimSpace(from))
	}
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
