// Package thread is the thread state machine: pure methods that change a
// State or refuse to. What a new status means for the environment is up to
// the caller (api.Service.change).
package thread

import "connectrpc.com/connect/v2"

type Status string

const (
	Starting      Status = "starting"
	Working       Status = "working"
	AwaitingInput Status = "awaiting_input"
	Errored       Status = "errored"
	Suspended     Status = "suspended" // idle, environment paused
)

type Mode string

const (
	AgentMode Mode = "agent" // every owner message starts a turn
	ChatMode  Mode = "chat"  // only messages mentioning the agent start a turn
)

type State struct {
	OwnerID string
	Status  Status
	Mode    Mode
	// Prompts delivered to the agent whose turn hasn't ended. Claude Code
	// queues prompts sent mid-turn or folds them into the running turn, so a
	// thread stays working until all have ended.
	Turns int
	// Requests is the number of teammate turn requests waiting for the
	// owner. Unless Trusted, a teammate's turn needs the owner's approval: it
	// runs on the owner's subscription, in a pod holding their credentials.
	Requests int
	Trusted  bool
	// APIKey: the owner runs Claude Code on an API key. On a subscription
	// only the owner runs the agent (Anthropic's terms): a teammate's post
	// never becomes a turn or a request, and there is no trust.
	APIKey bool
	// EnvAPIKey: the environment started with the owner's API key. A claude
	// process keeps the login it started with, so after a switch from a
	// subscription teammates wait until it restarts (TeammateTurns).
	EnvAPIKey bool
	// HandoffTo is the teammate the owner offered the thread to, until they
	// accept or decline or the owner cancels.
	HandoffTo string
}

var (
	ErrForbidden = connect.NewError(connect.CodePermissionDenied, "only the thread owner can do this")
	ErrNotReady  = connect.NewError(connect.CodeFailedPrecondition, "the environment is not ready")
	ErrNoRequest = connect.NewError(connect.CodeFailedPrecondition, "no turn request is waiting")
	ErrNoHandoff = connect.NewError(connect.CodeFailedPrecondition, "no handoff is waiting")
	ErrHandoff   = connect.NewError(connect.CodeInvalidArgument, "hand the thread to a teammate, one at a time")
	ErrBusy      = connect.NewError(connect.CodeFailedPrecondition, "the agent is working: try again once its turn has ended")
	ErrNoTrust   = connect.NewError(connect.CodeFailedPrecondition, "the owner runs the agent on their Claude subscription: only they can run it")
	ErrOnLogin   = connect.NewError(connect.CodeFailedPrecondition, "the agent still runs on your Claude subscription: it restarts on your API key once no turn runs, then teammates can run it")
)

// CheckOwner returns ErrForbidden unless by owns the thread.
func (s *State) CheckOwner(by string) error {
	if by != s.OwnerID {
		return ErrForbidden
	}
	return nil
}

// Trusts reports whether by may run the agent without the owner's approval:
// the owner, or anyone once the owner, on an API key, trusts teammates.
func (s *State) Trusts(by string) bool { return by == s.OwnerID || s.TeammateTurns() && s.Trusted }

// TeammateTurns reports whether a teammate's turn may run now: the thread is
// on an API key or the team's identity, and the environment started with it or starts anew. A
// teammate's turn never runs in a claude process started on a subscription.
func (s *State) TeammateTurns() bool { return s.APIKey && (s.EnvAPIKey || s.Status == Suspended) }

// Post is a message posted to the thread by a user, or by an agent of
// another thread.
type Post struct {
	By            string
	MentionsAgent bool
	MentionsUsers bool
	// Review: a diff review. The owner's review starts a turn only when it
	// mentions the agent, and otherwise leaves the mode alone.
	Review bool
	// OwnersAgent: an agent of the owner's other threads, posting through MCP.
	OwnersAgent bool
}

// Turn is what a post is to the agent.
type Turn int

const (
	NoTurn  Turn = iota // people talking
	Request             // a turn once the owner approves it
	Run                 // a turn now, see run
)

func (s *State) Send(p Post) (Turn, error) {
	owner := p.By == s.OwnerID
	switch {
	case p.Review && !p.MentionsAgent && owner && !p.MentionsUsers:
		return NoTurn, nil
	case p.MentionsAgent && (s.Trusts(p.By) || p.OwnersAgent), s.Mode == AgentMode && owner && !p.MentionsUsers:
		return Run, s.run()
	case p.MentionsAgent && s.APIKey:
		s.Requests++
		return Request, nil
	}
	// Someone other than the owner talking, or anyone mentioning a person,
	// makes the thread a conversation until the owner ends it. On a
	// subscription so does a teammate asking the agent: that is a proposal,
	// the owner's to send (api.SendMessage).
	s.Mode = ChatMode
	return NoTurn, nil
}

// run starts a turn, or queues it behind the running one. A suspended thread
// starts its environment first, with the prompt pending.
func (s *State) run() error {
	switch s.Status {
	case Starting, Errored:
		return ErrNotReady
	case Suspended:
		s.Status = Starting
	default:
		s.Status, s.Turns = Working, s.Turns+1
	}
	return nil
}

// Approve runs a teammate's turn request as their turn.
func (s *State) Approve(by string) error {
	if err := s.request(by); err != nil {
		return err
	}
	if !s.APIKey { // switched to a subscription; the requests are being withdrawn
		return ErrNoTrust
	}
	if !s.TeammateTurns() {
		return ErrOnLogin
	}
	if err := s.run(); err != nil {
		return err
	}
	s.Requests--
	return nil
}

// Decline drops a turn request.
func (s *State) Decline(by string) error {
	err := s.request(by)
	if err == nil {
		s.Requests--
	}
	return err
}

// request checks that by may answer a turn request, and that there is one.
func (s *State) request(by string) error {
	if err := s.CheckOwner(by); err != nil {
		return err
	}
	if s.Requests == 0 {
		return ErrNoRequest
	}
	return nil
}

// Trust lets teammates start turns without approval, or no longer.
func (s *State) Trust(on bool) error {
	if on && !s.APIKey {
		return ErrNoTrust
	}
	if on && !s.TeammateTurns() {
		return ErrOnLogin
	}
	s.Trusted = on
	return nil
}

// Offer offers the thread to a teammate. An idle agent first writes them a
// briefing, as the owner's last turn: it reports whether.
func (s *State) Offer(by, to string) (briefing bool, err error) {
	if err := s.CheckOwner(by); err != nil {
		return false, err
	}
	if to == "" || to == s.OwnerID || s.HandoffTo != "" {
		return false, ErrHandoff
	}
	s.HandoffTo = to
	if s.Status != AwaitingInput {
		return false, nil
	}
	return true, s.run()
}

// Accept makes the recipient of an offer the owner: the environment restarts
// with their login and secrets.
func (s *State) Accept(by string) error {
	if s.HandoffTo == "" {
		return ErrNoHandoff
	}
	if by != s.HandoffTo {
		return ErrForbidden
	}
	if s.Status == Working {
		return ErrBusy
	}
	// Trust was the old owner's, for their subscription.
	s.OwnerID, s.HandoffTo, s.Trusted = by, "", false
	return s.Restart(by)
}

// Withdraw ends an offer: the recipient declines it or the owner cancels it.
func (s *State) Withdraw(by string) error {
	if s.HandoffTo == "" {
		return ErrNoHandoff
	}
	if by != s.HandoffTo && by != s.OwnerID {
		return ErrForbidden
	}
	s.HandoffTo = ""
	return nil
}

// Restart starts the environment anew for by, the owner, never mid-turn.
func (s *State) Restart(by string) error {
	if err := s.CheckOwner(by); err != nil {
		return err
	}
	if s.Status == Working {
		return ErrBusy
	}
	s.Status, s.Turns = Starting, 0
	return nil
}

// Start starts an environment that is in status from, for by, the owner: a
// suspended one without a prompt, e.g. to open a terminal, or an errored one again.
func (s *State) Start(by string, from Status) error {
	if err := s.CheckOwner(by); err != nil || s.Status != from {
		return err
	}
	s.Status = Starting
	return nil
}

// Ready: the runner connected and its claude takes prompts. pending is
// whether a prompt waits to be delivered (the first one of a new thread), and
// queued how many it already got while it was getting ready: it runs them now.
// It reports whether to deliver the pending one.
func (s *State) Ready(pending bool, queued int) bool {
	// A fresh claude runs only what it was given, so this also ends a turn
	// lost with a restarted API. Ignored while suspended: that is a dying pod;
	// resuming goes through Starting.
	if s.Status == AwaitingInput || s.Status == Suspended {
		return false
	}
	s.Turns = queued
	if pending {
		s.Turns++
	}
	s.Status = AwaitingInput
	if s.Turns > 0 {
		s.Status = Working
	}
	return pending
}

// EndTurn: a turn ended, and with it prompts prompts (its own and those
// folded into it; at least one).
func (s *State) EndTurn(prompts int) {
	if s.Status == Working {
		if s.Turns = max(s.Turns-max(prompts, 1), 0); s.Turns == 0 {
			s.Status = AwaitingInput
		}
	}
}

// Lose: the runner disconnected, or a setup step failed (the runner then
// stays connected so the owner can debug in the terminal; a retry reruns
// setup). Suspending stops the runner on purpose.
func (s *State) Lose() {
	if s.Status != Suspended {
		s.Status, s.Turns = Errored, 0
	}
}

// Suspend: the thread has been idle for a while, or its owner put it away.
func (s *State) Suspend() {
	if s.Status != Working {
		s.Status = Suspended
	}
}

// MoveToKey suspends an idle environment that started on the owner's
// subscription while they are on an API key now: it resumes on the key with
// the next prompt, and teammates can run the agent then (TeammateTurns).
func (s *State) MoveToKey() {
	if s.Status == AwaitingInput && s.APIKey && !s.EnvAPIKey {
		s.Suspend()
	}
}
