package api

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect/v2"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// spawn creates req's sub-threads of parent, owned by owner, and announces
// them in the parent as actor. Repo, model, effort and profile default to the
// parent's. The base defaults to the parent's branch once it was pushed (its
// commits are on origin), else to the parent's base branch; for another repo, see startTries.
// With wake, their reports also wake the parent's agent (see wakeParent).
func (s *Service) spawn(ctx context.Context, parent store.Thread, owner, actor string, req *bandav1.CreateThreadsRequest, wake bool) ([]store.Thread, error) {
	repo, base := cmp.Or(req.RepoUrl, parent.RepoURL), req.BaseBranch
	if base == "" && repo == parent.RepoURL {
		base = parent.BaseBranch
		if pushed, err := s.store.Pushed(ctx, parent.ID); err != nil {
			return nil, err
		} else if pushed {
			base = parent.Branch
		}
	}
	by, team := actor, false
	if actor == "agent" { // the parent's agent wrote the prompt
		by = "agent:" + parent.ID
		// Its turn may be a teammate's, so its sub-thread can't run on the
		// owner's subscription.
		team = parent.TeamIdentity
		if parent.EnvAPIKey && !parent.APIKey {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "this thread's owner runs on their Claude subscription now, so only they can start sub-threads: do the work here")
		}
	}
	children, err := s.create(ctx, store.Thread{State: thread.State{OwnerID: owner}, TeamIdentity: team, ParentID: parent.ID, RepoURL: repo,
		BaseBranch: base, Model: parent.Model, Effort: parent.Effort, Profile: cmp.Or(req.Profile, parent.Profile),
		PermissionMode: parent.PermissionMode, WakeParent: wake}, by, req) // an agent's sub-thread asks no less than it does
	for _, child := range children {
		logged("report to parent thread", child.ID, s.post(ctx, child.ParentID, actor, &bandav1.LineageUpdate{ThreadId: child.ID, Title: child.Title, Status: bandav1.Status_STATUS_STARTING}))
	}
	return children, err
}

// checkFanOut refuses a sub-thread by parent's agent beyond the depth and
// running-thread limits, saying what to do instead.
// ponytail: check then create, so parallel calls can overshoot the running cap by a few.
func (s *Service) checkFanOut(ctx context.Context, parent store.Thread) error {
	depth, err := s.store.Depth(ctx, parent.ID)
	if err != nil {
		return err
	}
	if depth+1 > s.MaxSubthreadDepth {
		return connect.NewError(connect.CodeResourceExhausted, fmt.Sprintf(
			"sub-threads may nest only %d deep and this thread is at depth %d: do the work here, or ask the parent thread to split it", s.MaxSubthreadDepth, depth))
	}
	n, err := s.store.AgentSpawned(ctx, parent.OwnerID)
	if err != nil {
		return err
	}
	if n >= s.MaxAgentThreads {
		return connect.NewError(connect.CodeResourceExhausted, fmt.Sprintf(
			"the owner has at most %d running sub-threads started by agents: wait until some finish and are paused, or do the work here", s.MaxAgentThreads))
	}
	return nil
}

// maxAgentTurns is how many turns an agent may start in another thread until a
// person posts in either: enough rounds to direct a sub-thread, and an end to
// two agents asking each other for more.
const maxAgentTurns = 10

// checkAgentTurns refuses the agent of thread from another turn in thread id
// beyond maxAgentTurns, saying what to do instead.
// ponytail: check then post, so parallel calls can overshoot by a few.
func (s *Service) checkAgentTurns(ctx context.Context, from, id string) error {
	n, err := s.store.AgentTurns(ctx, from, id)
	if err != nil {
		return err
	}
	if n >= maxAgentTurns {
		return connect.NewError(connect.CodeResourceExhausted, fmt.Sprintf(
			"you started %d turns in that thread since a person last posted in it or in yours: do the work here, or end your turn and say what you need, until one does", n))
	}
	return nil
}

// maxLineage is how much of a reply or an error a LineageUpdate quotes.
const maxLineage = 200

// reportToParent tells the parent of t, if it has one, when these events of
// its last change mean that it finished its turns or failed, and wakes the
// parent's agent if t asks for it.
func (s *Service) reportToParent(ctx context.Context, t store.Thread, events []*bandav1.Event) {
	status, text := lineageStatus(events)
	if status == bandav1.Status_STATUS_UNSPECIFIED || t.ParentID == "" {
		return
	}
	if text == "" {
		last, err := s.store.LastAgentText(ctx, t.ID)
		logged("last agent text", t.ID, err)
		text = firstLine(last, maxLineage)
	}
	u := &bandav1.LineageUpdate{ThreadId: t.ID, Title: t.Title, Status: status, Text: text}
	logged("report to parent thread", t.ID, s.post(ctx, t.ParentID, "system", u))
	if t.WakeParent {
		s.wakeParent(ctx, t, u)
	}
}

// wakeParent starts a turn of the parent's agent about a report u of child,
// as child's own agent posting with mention_agent would: no approval, a
// paused parent wakes, a working one queues it, chat mode doesn't stop it.
// A starting or errored parent isn't woken. mayWake is the loop guard.
func (s *Service) wakeParent(ctx context.Context, child store.Thread, u *bandav1.LineageUpdate) {
	posted, err := s.store.LastPost(ctx, child.ID, child.ParentID)
	if logged("last post", child.ID, err) || !mayWake(child.WokeParent, posted) {
		return
	}
	_, err = s.SendMessage(WithUser(ctx, "agent:"+child.ID), &bandav1.SendMessageRequest{ThreadId: child.ParentID,
		Message: &bandav1.Message{Text: wakeText(u), MentionsAgent: true}})
	if err != nil {
		slog.Warn("wake parent thread", "thread", child.ID, "parent", child.ParentID, "err", err)
		return
	}
	_, err = s.change(ctx, child.ID, func(c *change) error { c.WokeParent = new(time.Now()); return nil })
	logged("record parent wake", child.ID, err)
}

// mayWake is the loop guard, so that two agents don't keep each other busy
// on the owner's subscription without a person: a sub-thread wakes its parent
// the first time (woke is nil), then only once a person posted in either
// thread (posted is the latest such post) since it last did.
func mayWake(woke, posted *time.Time) bool {
	return woke == nil || posted != nil && posted.After(*woke)
}

// wakeText is what a report asks of the parent's agent it wakes.
func wakeText(u *bandav1.LineageUpdate) string {
	return lineageLine(u) + "\nYou started this sub-thread with wake_parent. Read it with read_thread (thread_id " + u.ThreadId +
		", include_diff for its changes) and carry on from its result."
}

// lineageStatus is what a batch of a thread's events means for its parent:
// AWAITING_INPUT if its last turn ended (text set if it failed), ERRORED if
// the thread failed (text is why), else UNSPECIFIED.
func lineageStatus(events []*bandav1.Event) (bandav1.Status, string) {
	var ended *bandav1.TurnEnded
	for _, e := range events {
		if t := e.GetTurnEnded(); t != nil {
			ended = t
		}
	}
	for _, e := range events {
		switch sc := e.GetStatusChanged(); sc.GetStatus() {
		case bandav1.Status_STATUS_AWAITING_INPUT:
			if ended == nil { // ready without a turn, e.g. resumed for a terminal
				continue
			}
			if ended.IsError {
				return sc.Status, "Turn failed: " + firstLine(ended.Error, maxLineage)
			}
			return sc.Status, ""
		case bandav1.Status_STATUS_ERRORED:
			return sc.Status, cmp.Or(firstLine(sc.Reason, maxLineage), "The environment failed or was lost.")
		}
	}
	return bandav1.Status_STATUS_UNSPECIFIED, ""
}
