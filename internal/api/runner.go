package api

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"strings"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
	"github.com/jhoogstraat/banda/internal/wire"
)

func (s *Service) Connect(ctx context.Context, stream bandav1connect.RunnerServiceConnectServerStream) error {
	first, err := stream.Receive()
	if err != nil {
		return err
	}
	hello := first.GetHello()
	if hello == nil {
		return connect.NewError(connect.CodeInvalidArgument, "first message must be hello")
	}
	r := newConn()
	// id is the thread, or for a login environment its loginKey.
	id, owner := hello.ThreadId, hello.LoginUserId
	if owner != "" {
		id = loginKey(owner)
	}
	if owner == "" && hello.Contract != wire.Contract {
		return s.replaceOutdated(ctx, id, hello.Token)
	}
	if err := s.register(ctx, id, owner, hello.Token, r); err != nil {
		return err
	}
	// What the runner sent before it went away still happened: store it all,
	// though the stream's context ends with the stream.
	bg := context.WithoutCancel(ctx)
	sent := make(chan struct{})
	defer func() { <-sent }() // sending once this has returned would panic in net/http
	defer s.lost(bg, id, r)   // closes r, which ends the sending
	if owner == "" {
		go s.pushIdTokens(ctx, id, hello.Token, r)
	}

	go func() {
		defer close(sent)
		for {
			select {
			case <-r.ctx.Done():
				return
			case msg := <-r.out:
				if err := stream.Send(msg); err != nil {
					slog.Warn("send to runner", "thread", id, "err", err)
					r.close()
					return
				}
			}
		}
	}()
	gone := make(chan struct{})
	go func() {
		defer close(gone)
		for {
			msg, err := stream.Receive()
			if err != nil {
				return
			}
			s.redactRunner(id, r, msg)
			s.received(bg, id, r, msg)
		}
	}()
	select {
	case <-gone:
	case <-r.ctx.Done():
	}
	return nil
}

// register makes r the runner of id: a thread, or with owner their login
// environment. The token alone doesn't replace a runner that still answers:
// that one is the pod's. A restarted container finds its old stream gone, or
// dead and not answering.
func (s *Service) register(ctx context.Context, id, owner, token string, r *conn) error {
	connected := connect.NewError(connect.CodeAlreadyExists, "a runner is already connected for this environment")
	check := func() error {
		if owner == "" {
			_, err := s.runnerThread(ctx, id, token)
			return err
		}
		if !s.store.CheckLoginToken(ctx, owner, token) {
			return connect.NewError(connect.CodeUnauthenticated, "unknown user or bad token")
		}
		return nil
	}
	if err := check(); err != nil {
		return err
	}
	old := s.connected(id)
	if old != nil && old.answers(ctx) {
		return connected
	}
	if owner != "" {
		if err := check(); err != nil {
			return err
		}
		if !s.attach(id, old, r) {
			return connected
		}
		return nil
	}
	t, err := s.change(ctx, id, func(c *change) error {
		if !isRunner(*c.Thread, token) { // it changed while the old one was asked
			return errBadToken
		}
		if !s.attach(id, old, r) {
			return connected
		}
		// The pod's environment has the settings it was created with; a
		// container restart in the same pod would miss later changes.
		c.conn = r
		c.tell(command(agentSettings(c.Thread)))
		return nil
	})
	if err == nil && t.Status == thread.Suspended { // the API stopped before it had paused the environment
		go s.suspend(context.WithoutCancel(ctx), t)
	}
	return err
}

// replaceOutdated refuses the runner of another release than the API's, and
// starts its environment again on the API's sandbox image, with its volumes. It
// is no loss: a runner exits with its connection, so this one is a container
// that just restarted, and has no turn. A login environment's may stay, as its
// terminal is all it has.
func (s *Service) replaceOutdated(ctx context.Context, id, token string) error {
	if _, err := s.runnerThread(ctx, id, token); err != nil {
		return err
	}
	t, err := s.change(ctx, id, func(c *change) error {
		switch {
		case !isRunner(*c.Thread, token):
			return errBadToken
		case c.Status == thread.Suspended:
		case c.EnvStartedAt.After(s.since):
			c.lose(0, reasonWrongImage)
		default:
			c.resolvePermissions(bandav1.PermissionDecision_PERMISSION_DECISION_LOST, "")
			c.lose(0, reasonOutdated)
			c.Status = thread.Starting
			c.restart()
		}
		return nil
	})
	if err != nil {
		return err
	}
	if t.Status == thread.Suspended { // as in register
		go s.suspend(context.WithoutCancel(ctx), t)
	}
	return connect.NewError(connect.CodeFailedPrecondition, "this runner is of another release than the API")
}

// lost: r's connection ended. If it still was id's runner, so did the
// thread's environment.
func (s *Service) lost(ctx context.Context, id string, r *conn) {
	if isLogin(id) {
		s.detach(id, r)
		return
	}
	_, err := s.change(ctx, id, func(c *change) error {
		if s.detach(id, r) {
			c.conn = nil
			c.resolvePermissions(bandav1.PermissionDecision_PERMISSION_DECISION_LOST, "")
			c.lose(0, reasonDisconnected)
		}
		return nil
	})
	logged("store lost environment", id, err)
}

// received handles a message of id's runner r. Of one that was replaced
// meanwhile nothing counts any more: its pod was another owner's, or is dead.
func (s *Service) received(ctx context.Context, id string, r *conn, msg *bandav1.ConnectRequest) {
	if msg.RequestId != "" {
		r.answered(msg)
		return
	}
	if out := msg.GetTerminalOutput(); out != nil {
		s.terminalOutput(r, out)
		return
	}
	if s.connected(id) != r {
		return
	}
	if owner, login := strings.CutPrefix(id, sandbox.LoginPrefix); login {
		if k := msg.GetLoginStatus(); k != nil { // it reports nothing else
			if err := s.store.SetLogin(ctx, owner, k.Harness, k.LoggedIn); err != nil {
				slog.Error("store login status", "user", owner, "err", err)
			}
			s.touchAll(owner) // a login needed is in their inbox
		}
		return
	}
	if e := msg.GetEvent(); e.GetAgentTextDelta() != nil || e.GetAgentRetrying() != nil {
		s.broadcast(id, &bandav1.Event{ThreadId: id, Actor: "agent", Time: timestamppb.Now(), Kind: e.Kind})
		return
	}
	stored := false // whether the change was made
	t, err := s.change(ctx, id, func(c *change) error {
		if c.conn != r {
			return nil
		}
		stored = true
		switch k := msg.Kind.(type) {
		case *bandav1.ConnectRequest_Ready:
			return c.ready(k.Ready.NewSession)
		case *bandav1.ConnectRequest_Event:
			c.agentEvent(k.Event)
		case *bandav1.ConnectRequest_LoginStatus:
			return c.tx.SetLogin(ctx, c.OwnerID, k.LoginStatus.Harness, k.LoginStatus.LoggedIn)
		case *bandav1.ConnectRequest_PreviewPorts:
			s.setPorts(id, r, k.PreviewPorts.Ports)
			c.announcePorts(k.PreviewPorts.Ports)
		case *bandav1.ConnectRequest_Diff:
			// The runner sends it after every turn: only a change makes viewers fetch it again.
			var err error
			if stored, err = c.tx.SetDiff(ctx, c.Thread, k.Diff.Diff); stored {
				c.events = append(c.events, &bandav1.Event{Actor: "system", Kind: &bandav1.Event_DiffChanged{DiffChanged: &emptypb.Empty{}}})
			}
			return err
		}
		return nil
	})
	if err != nil {
		slog.Error("store what the runner sent", "thread", id, "err", err)
		if msg.GetReady() != nil {
			r.close() // it would wait for prompts forever
		}
		return
	}
	if !stored {
		return
	}
	e := msg.GetEvent()
	if msg.GetLoginStatus() != nil {
		s.touchAll(t.OwnerID)
	}
	if msg.GetDiff() != nil {
		s.noticeOverlaps(ctx, id)
	}
	if e.GetTurnEnded() != nil || e.GetAutoPush().GetBranchPushed() { // the agent may have opened a pull request itself
		go s.spot(ctx, id)
	}
	// Asking keeps a parked thread's turn open; a turn's end and a claude that
	// started just before a switch to the key may have the thread suspended.
	if e.GetPermissionRequested() != nil || (e.GetTurnEnded() != nil || msg.GetReady() != nil) && t.Status == thread.AwaitingInput {
		s.rest(ctx, id)
	}
}

// agentEvent stores what the runner reports of its agent, with what it means
// for the thread. Anything else isn't the runner's to say: sandboxes are untrusted.
func (c *change) agentEvent(e *bandav1.Event) {
	said := &bandav1.Event{Actor: "agent", Kind: e.Kind}
	switch k := e.Kind.(type) {
	case *bandav1.Event_AgentText, *bandav1.Event_AgentThinking, *bandav1.Event_PlanChanged, *bandav1.Event_SlashCommands,
		*bandav1.Event_ToolCall, *bandav1.Event_ToolResult,
		*bandav1.Event_SetupStep:
	case *bandav1.Event_TurnEnded:
		c.CostUSD += k.TurnEnded.CostUsd
		if id := k.TurnEnded.NewSession; id != "" {
			c.Session, c.ClearedSeq = id, c.LastSeq
		}
	case *bandav1.Event_Notice:
		said.Actor = "system"
	case *bandav1.Event_AutoPush:
		c.AutoPush = k.AutoPush.State.String()
	case *bandav1.Event_PermissionModeChanged: // EnterPlanMode; every other mode is people's to choose
		if k.PermissionModeChanged.Mode != bandav1.PermissionMode_PERMISSION_MODE_PLAN || c.PermissionMode == "plan" {
			return
		}
		c.PermissionMode = "plan"
	case *bandav1.Event_PermissionRequested:
		if c.Permissions == nil {
			c.Permissions = map[string]string{}
		}
		c.Permissions[k.PermissionRequested.Id] = k.PermissionRequested.ToolName
	case *bandav1.Event_PermissionResolved: // the agent withdrew it
		if _, ok := c.Permissions[k.PermissionResolved.Id]; !ok {
			return // answered already
		}
		delete(c.Permissions, k.PermissionResolved.Id)
		said.Actor = "system"
	default:
		slog.Warn("a runner sent an event that isn't its own", "thread", c.ID, "kind", fmt.Sprintf("%T", e.Kind))
		return
	}
	c.events = append(c.events, said)
	if step := e.GetSetupStep(); step.GetState() == bandav1.SetupState_SETUP_STATE_FAILED {
		c.lose(0, "Setup failed: "+step.Title) // the runner stays up for debugging but won't start the agent
	}
	if end := e.GetTurnEnded(); end != nil {
		c.EndTurn(int(end.Prompts))
		c.resolvePermissions(bandav1.PermissionDecision_PERMISSION_DECISION_CANCELED, "") // left behind, nobody can answer them any more
	}
}

// ready marks the environment ready and hands over the pending prompt, with
// what was posted since it was kept. A new session of a thread that already
// had turns gets the conversation with it (see run).
func (c *change) ready(newSession bool) error {
	// A new claude process: requests of the one before are gone, and its turns,
	// e.g. if the API restarted mid-turn.
	c.resolvePermissions(bandav1.PermissionDecision_PERMISSION_DECISION_LOST, "")
	had := c.loseTurns(c.conn.queued)
	if newSession && !had {
		var err error
		if had, err = c.hadTurns(); err != nil {
			return err
		}
	}
	c.SessionMoved = c.SessionMoved || newSession && had
	names := c.names()
	if c.PendingTeammate && !c.EnvAPIKey {
		// The owner switched to their subscription since: a teammate's
		// turn never runs on it (Anthropic's terms).
		c.emit("system", &bandav1.Notice{Text: "The waiting prompt didn't run: it held a teammate's turn, and " +
			actorName(names, c.OwnerID) + " runs the agent on their Claude subscription now, so only they can."})
		c.PendingPrompt, c.PendingImages, c.PendingTeammate = "", nil, false
	}
	deliver := c.Ready(c.PendingPrompt != "", c.conn.queued)
	c.conn.ready = true
	c.configure() // before the prompt, so its first tool call already asks as it should
	if !deliver {
		return nil
	}
	unseen, texts, err := c.unseen(nil) // the pending prompt covers the events through DeliveredSeq
	if err != nil {
		return err
	}
	posted, images := postedSince(names, unseen, texts)
	p := prompt{text: c.PendingPrompt, images: append(c.PendingImages, images...), teammate: c.PendingTeammate}
	if posted != "" {
		p.text += "\n\nMessages posted in this thread since:\n" + posted
	}
	c.PendingPrompt, c.PendingImages, c.PendingTeammate = "", nil, false
	c.DeliveredSeq = c.LastSeq
	c.RanModel, c.RanEffort = c.Model, c.Effort // also when they changed while the prompt waited
	return c.run(p)
}

// hadTurns reports whether the agent ended a turn for the thread's current
// owner: a handoff's first prompt brings the conversation before it.
func (c *change) hadTurns() (bool, error) {
	turn, err := c.tx.LatestOf(c.ctx, c.ID, math.MaxInt64, 1, "turnEnded")
	if err != nil || len(turn) == 0 {
		return false, err
	}
	handoffs, err := c.tx.EventsOf(c.ctx, c.ID, turn[0].Seq, "handoffResolved")
	return !slices.ContainsFunc(handoffs, func(e *bandav1.Event) bool { return e.GetHandoffResolved().Accepted }), err
}

// announcePorts tells the chat about each port that starts listening while
// the runner is connected, once per connection. The ports of its first report
// were up before (a reconnect after an API restart) and aren't announced.
func (c *change) announcePorts(ports []*bandav1.PreviewPort) {
	first := c.conn.seen == nil
	if first {
		c.conn.seen = map[uint32]bool{}
	}
	for _, p := range ports {
		if !first && !c.conn.seen[p.Port] {
			c.emit("system", p)
		}
		c.conn.seen[p.Port] = true
	}
}

func (s *Service) setPorts(id string, r *conn, ports []*bandav1.PreviewPort) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r.ports = ports
	s.touch(id)
}

func agentSettings(t *store.Thread) *bandav1.AgentSettings {
	return &bandav1.AgentSettings{Model: t.Model, Effort: t.Effort, Profile: t.Profile, Session: t.Session}
}
