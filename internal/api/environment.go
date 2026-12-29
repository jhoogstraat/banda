package api

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// A thread's environment follows its status (see change): provision starts
// it, suspend pauses it, and expire has a paused one deleted. Each looks at
// the thread again while it holds live.env, since a post or a settle may have
// come in between; what that needs comes after it.

// provision starts the environment that change.restart asked for with token.
func (s *Service) provision(ctx context.Context, id, token string) {
	l := s.live(id)
	l.env.Lock()
	defer l.env.Unlock()
	t, err := s.store.Get(ctx, id)
	if err != nil {
		slog.Error("provision sandbox", "thread", id, "err", err)
		return
	}
	if t.Status != thread.Starting || t.RunnerHash != store.TokenHash(token) {
		return // suspended or started once more since
	}
	secrets, err := s.store.SecretNames(ctx, t.OwnerID)
	var git store.GitIdentity // the owner's: after a handoff, the new owner's
	if err == nil {
		git, err = s.store.GitIdentity(ctx, t.OwnerID)
	}
	if err == nil {
		// As stored with the token, so the thread knows what its claude runs on.
		method := "subscription"
		if t.EnvAPIKey {
			method = "api_key"
		}
		if t.TeamIdentity {
			method = sandbox.AuthTeam
		}
		err = s.sandboxes.Ensure(ctx, t, token, method, secrets, git)
	}
	if err != nil {
		slog.Error("provision sandbox", "thread", id, "err", err)
		s.failStart(ctx, t, reasonProvision)
		return
	}
	s.watchStart(id, true)
}

// failStart ends t's start, which can't succeed.
func (s *Service) failStart(ctx context.Context, t store.Thread, why string) {
	_, err := s.change(ctx, t.ID, func(c *change) error {
		if c.Status == thread.Starting && c.RunnerHash == t.RunnerHash {
			c.lose(0, why)
		}
		return nil
	})
	if err != nil {
		slog.Error("store failed start", "thread", t.ID, "err", err)
	}
}

// suspend pauses the environment of t, which was just suspended, once its
// runner pushed its work a last time.
func (s *Service) suspend(ctx context.Context, t store.Thread) {
	pushed := s.pushAll(ctx, t.ID)
	time.Sleep(s.SuspendPause)
	l := s.live(t.ID)
	l.env.Lock()
	suspended := false
	_, err := s.change(ctx, t.ID, func(c *change) error {
		// Otherwise a post or a wake since then wins, and its environment stays up.
		if suspended = c.Status == thread.Suspended && c.RunnerHash == t.RunnerHash; suspended {
			c.EnvPushed = pushed && c.RepoURL != "" // without a repository the work lives only in the volume
		}
		return nil
	})
	if err == nil && suspended {
		err = s.sandboxes.Suspend(ctx, t.ID)
	}
	l.env.Unlock()
	if err != nil {
		slog.Error("suspend sandbox", "thread", t.ID, "err", err)
	} else if suspended {
		s.expire(ctx, t.ID)
	}
}

// pushAll has the thread's runner push once more, after any push still
// running, and reports whether all its work is on origin. Without a runner,
// or an answer within a minute, nobody knows.
func (s *Service) pushAll(ctx context.Context, id string) bool {
	r := s.connected(id)
	if r == nil {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	res, err := r.ask(ctx, command(&bandav1.Push{Suspend: true}))
	return err == nil && res.GetPushed().GetState() == bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED
}

// expire has the thread's environment deleted when deleteAt says so, or no
// longer. The controller deletes the Sandbox and its home volume then, and the
// sweep tells the chat.
func (s *Service) expire(ctx context.Context, id string) {
	l := s.live(id)
	l.env.Lock()
	defer l.env.Unlock()
	t, err := s.store.Get(ctx, id)
	var settled *time.Time
	if err == nil {
		settled, err = s.store.SettledAt(ctx, t.OwnerID, id)
	}
	now := time.Now()
	at := s.deleteAt(t, settled, now)
	if err == nil && (t.EnvDeleteAt == nil && at == nil || t.EnvDeleteAt != nil && (at != nil && at.Equal(*t.EnvDeleteAt) || !t.EnvDeleteAt.After(now))) {
		return // as it is, or deleted already
	}
	if err == nil {
		err = s.sandboxes.ScheduleDelete(ctx, id, at)
	}
	if err == nil {
		_, err = s.change(ctx, id, func(c *change) error {
			if c.RunnerHash == t.RunnerHash { // else it starts again, which cancels the deletion
				c.EnvDeleteAt = at
			}
			return nil
		})
	}
	if err != nil {
		slog.Error("schedule environment deletion", "thread", id, "err", err)
	}
}

// deleteAt is when t's environment may be deleted, or nil: only once it is
// suspended with all its work on origin (never without a repository), and then
// DeleteSettledAfter its owner settled the thread, else at once if the thread
// had no activity for DeleteIdleAfter.
func (s *Service) deleteAt(t store.Thread, settled *time.Time, now time.Time) *time.Time {
	switch {
	case t.Status != thread.Suspended || !t.EnvPushed || t.RepoURL == "":
	case settled != nil:
		return new(settled.Add(s.DeleteSettledAfter))
	case s.DeleteIdleAfter > 0 && t.UpdatedAt.Before(now.Add(-s.DeleteIdleAfter)):
		return &now
	}
	return nil
}

// park notes how the thread's owner put it away, "snoozed" or "settled", or
// that they took it back (""), before it was suspended for it. Resuming waits
// for the next prompt.
func (s *Service) park(ctx context.Context, id, how string) {
	l := s.live(id)
	s.mu.Lock()
	l.parked = how
	s.mu.Unlock()
	if how != "" {
		s.rest(ctx, id)
	}
}

// rest suspends the thread if its owner put it away, or if its environment
// must move to their API key. A running turn finishes first (its end calls
// this again), unless it waits for a permission in a thread put away: that
// would keep it open for good, out of the owner's inbox, so the request is
// denied and the turn stopped.
func (s *Service) rest(ctx context.Context, id string) {
	l := s.live(id)
	_, err := s.change(ctx, id, func(c *change) error {
		s.mu.Lock()
		how := l.parked
		if c.Status != thread.Working {
			l.parked = ""
		}
		s.mu.Unlock()
		if how == "" {
			c.MoveToKey()
			return nil
		}
		c.Suspend()
		if c.Status == thread.Working && len(c.Permissions) > 0 {
			reason := "The thread's owner " + how + " it, so it is being suspended."
			deny := bandav1.PermissionDecision_PERMISSION_DECISION_DENY
			for _, rid := range c.resolvePermissions(deny, reason) {
				c.tell(command(&bandav1.PermissionCommand{RequestId: rid, Decision: deny, Message: reason}))
			}
			c.tell(stop)
		}
		return nil
	})
	if err != nil {
		slog.Error("suspend thread", "thread", id, "err", err)
	}
}

// stop interrupts the running turn.
var stop = &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_Stop{Stop: &emptypb.Empty{}}}

// Wake resumes a suspended environment without a prompt.
func (s *Service) Wake(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	return s.start(ctx, req.ThreadId, thread.Suspended)
}

// Retry starts an errored environment again.
func (s *Service) Retry(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	return s.start(ctx, req.ThreadId, thread.Errored)
}

func (s *Service) start(ctx context.Context, id string, from thread.Status) (*emptypb.Empty, error) {
	by := user(ctx)
	_, err := s.change(ctx, id, func(c *change) error { return c.Start(by, from) })
	return &emptypb.Empty{}, err
}

// Sweep does every so often what no call does: it suspends environments idle
// for longer than idle, deletes and reports old ones, and cleans up.
func (s *Service) Sweep(ctx context.Context, idle, every time.Duration) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
		before := time.Now().Add(-idle)
		pushed := time.Time{} // none
		if s.DeleteIdleAfter > 0 {
			pushed = time.Now().Add(-s.DeleteIdleAfter)
		}
		threads, err := s.store.Due(ctx, before, pushed)
		if err != nil {
			slog.Error("find threads to sweep", "err", err)
		}
		for _, t := range threads {
			switch {
			case t.Status == thread.Starting:
				s.watchStart(t.ID, false) // e.g. after an API restart
			case t.EnvDeleteAt != nil:
				s.reportDeleted(ctx, t.ID)
			case t.Status == thread.Suspended:
				s.expire(ctx, t.ID)
			default:
				s.suspendIdle(ctx, t.ID, before)
			}
		}
		s.suspendIdleLogins(ctx)
		if err := s.store.PrunePushSubscriptions(ctx, time.Now().Add(-30*24*time.Hour)); err != nil {
			slog.Error("prune push subscriptions", "err", err)
		}
		if err := s.store.PruneAppSessions(ctx); err != nil {
			slog.Error("prune app sessions", "err", err)
		}
	}
}

func (s *Service) suspendIdle(ctx context.Context, id string, before time.Time) {
	_, err := s.change(ctx, id, func(c *change) error {
		if c.UpdatedAt.Before(before) && !s.inTerminal(c.conn) { // terminal use is activity too
			c.Suspend()
		}
		return nil
	})
	if err != nil {
		slog.Error("suspend idle thread", "thread", id, "err", err)
	}
}

// inTerminal reports whether someone has a terminal open on the runner.
func (s *Service) inTerminal(r *conn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return r != nil && r.term != nil
}

// reportDeleted tells the chat that the thread's environment was deleted.
func (s *Service) reportDeleted(ctx context.Context, id string) {
	_, err := s.change(ctx, id, func(c *change) error {
		if c.EnvDeleteAt != nil && !c.EnvDeleted {
			c.EnvDeleted = true
			c.emit("system", &bandav1.Notice{Text: "The unused environment was deleted; its branch is on origin. Recreate it to continue."})
		}
		return nil
	})
	if err != nil {
		slog.Error("report deleted environment", "thread", id, "err", err)
	}
}

// watchStart looks at a starting thread's pod every StartPoll until the
// runner connects or the thread leaves starting: viewers get what
// Kubernetes says it waits on (EnvWaiting, ephemeral like the agent's
// retries), and a start that can't succeed by itself ends as errored with
// that reason (see sandbox.Waiting), as does one without a runner
// StartDeadline after it began, by the store's clock so an API restart
// doesn't renew it. One watch per thread; a new start (anew) resets its clock,
// so the pod from before it isn't judged.
func (s *Service) watchStart(id string, anew bool) {
	l := s.live(id)
	s.mu.Lock()
	watched := !l.started.IsZero()
	if anew || !watched {
		l.started = time.Now()
	}
	s.mu.Unlock()
	if !watched {
		go s.watchStarting(context.Background(), id, l)
	}
}

func (s *Service) watchStarting(ctx context.Context, id string, l *live) {
	last := "" // what Kubernetes last said, for the deadline's message
	for {
		time.Sleep(s.StartPoll)
		s.mu.Lock()
		since, up := l.started, l.conn != nil
		s.mu.Unlock()
		t, err := s.store.Get(ctx, id)
		if err != nil || t.Status != thread.Starting {
			s.mu.Lock()
			done := l.started.Equal(since) // else it started again since: look again
			if done {
				l.started, l.waiting = time.Time{}, ""
			}
			s.mu.Unlock()
			if done {
				return
			}
			continue
		}
		if up {
			s.showWaiting(id, "") // its setup still runs
			continue
		}
		if time.Since(since) < s.StartPoll {
			continue
		}
		why, failed, err := s.sandboxes.Waiting(ctx, id, false)
		if err != nil {
			slog.Error("look at starting environment", "thread", id, "err", err)
		}
		last = or(why, last)
		if !failed && time.Since(t.EnvStartedAt) > s.StartDeadline {
			why, failed = s.tooLong(last), true
		}
		if failed {
			s.failStart(ctx, t, why) // the next look ends the watch
		} else if err == nil {
			s.showWaiting(id, why)
		}
	}
}

// showWaiting tells viewers what a starting thread waits on: its page every
// time, for those who just came, and the lists when that changed.
func (s *Service) showWaiting(id, why string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.liveLocked(id)
	changed := l.waiting != why
	l.waiting = why
	if changed {
		for w := range l.watchers {
			w.dirty.wake()
		}
		for w := range s.inbox {
			if w.team || w.ids[id] {
				w.wake()
			}
		}
	}
	if changed || why != "" {
		s.broadcastLocked(id, []*bandav1.Event{ephemeral(id, "system", &bandav1.EnvWaiting{Reason: why})})
	}
}

// tooLong is why a start ended at StartDeadline, given what Kubernetes last said.
func (s *Service) tooLong(why string) string {
	return "The environment didn't start within " + strings.Replace(s.StartDeadline.String(), "m0s", "m", 1) + ": " + or(why, "its runner never connected")
}

// waitRunner waits for the runner connected as key to connect, telling
// waiting what its environment waits on every StartPoll (see
// sandbox.Waiting). It fails with the reason once the environment can't
// start, or StartDeadline after it began waiting: the thread's own start ends
// by its watch, and a login environment has no other.
func (s *Service) waitRunner(ctx context.Context, key string, waiting func(string) error) (*conn, error) {
	deadline, last := time.Now().Add(s.StartDeadline), ""
	for next := time.Now(); ; {
		if r := s.connected(key); r != nil {
			return r, nil
		}
		if time.Now().After(next) {
			next = time.Now().Add(s.StartPoll)
			why, failed, err := s.sandboxes.Waiting(ctx, key, true)
			if err != nil {
				return nil, err
			}
			if failed {
				return nil, connect.NewError(connect.CodeFailedPrecondition, why)
			}
			last = or(why, last)
			if time.Now().After(deadline) {
				return nil, connect.NewError(connect.CodeFailedPrecondition, s.tooLong(last))
			}
			if err := waiting(or(why, "Starting the environment…")); err != nil {
				return nil, err
			}
		}
		select {
		case <-ctx.Done():
			return nil, errNotRunning
		case <-time.After(500 * time.Millisecond):
		}
	}
}
