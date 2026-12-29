package thread

import (
	"errors"
	"testing"
)

func TestState(t *testing.T) {
	// The owner runs Claude Code on an API key; on a subscription (sub) only they run the agent.
	idle := State{OwnerID: "ann", Status: AwaitingInput, Mode: AgentMode, APIKey: true, EnvAPIKey: true}
	chat := State{OwnerID: "ann", Status: AwaitingInput, Mode: ChatMode, APIKey: true, EnvAPIKey: true}
	sub := State{OwnerID: "ann", Status: AwaitingInput, Mode: AgentMode}
	with := func(s State, f func(*State)) State { f(&s); return s }
	// Switched to an API key, the environment still on the subscription it started with.
	onLogin := with(idle, func(s *State) { s.EnvAPIKey = false })
	working := func(s State, turns int) State { s.Status, s.Turns = Working, turns; return s }

	tests := []struct {
		name string
		in   State
		do   func(*State) (any, error)
		want State
		out  any // Send's Turn, whether Offer asks for a briefing, whether Ready delivers
		err  error
	}{
		{"owner prompts agent", idle, send(Post{By: "ann"}),
			working(idle, 1), Run, nil},
		{"other user switches to chat", idle, send(Post{By: "bob"}),
			chat, NoTurn, nil},
		{"other user mentioning agent asks the owner, stays agent mode", idle, send(Post{By: "bob", MentionsAgent: true}),
			with(idle, func(s *State) { s.Requests = 1 }), Request, nil},
		{"requests pile up, even while starting", with(idle, func(s *State) { s.Status, s.Requests = Starting, 1 }), send(Post{By: "bob", MentionsAgent: true}),
			with(idle, func(s *State) { s.Status, s.Requests = Starting, 2 }), Request, nil},
		{"a request leaves a suspended thread asleep", with(chat, func(s *State) { s.Status = Suspended }), send(Post{By: "bob", MentionsAgent: true}),
			with(chat, func(s *State) { s.Status, s.Requests = Suspended, 1 }), Request, nil},
		{"trusted thread: other user mentioning agent starts turn", with(idle, func(s *State) { s.Trusted = true }), send(Post{By: "bob", MentionsAgent: true}),
			with(working(idle, 1), func(s *State) { s.Trusted = true }), Run, nil},
		{"the owner's agents start turns without approval", idle, send(Post{By: "agent:t2", MentionsAgent: true, OwnersAgent: true}),
			working(idle, 1), Run, nil},
		{"subscription: a teammate mentioning the agent posts, no request", sub, send(Post{By: "bob", MentionsAgent: true}),
			with(sub, func(s *State) { s.Mode = ChatMode }), NoTurn, nil},
		{"subscription: another owner's agent mentioning the agent posts", sub, send(Post{By: "agent:t2", MentionsAgent: true}),
			with(sub, func(s *State) { s.Mode = ChatMode }), NoTurn, nil},
		{"subscription: the owner's agents start turns", sub, send(Post{By: "agent:t2", MentionsAgent: true, OwnersAgent: true}),
			working(sub, 1), Run, nil},
		{"subscription: trust left on doesn't let teammates run it", with(sub, func(s *State) { s.Trusted = true }), send(Post{By: "bob", MentionsAgent: true}),
			with(sub, func(s *State) { s.Trusted, s.Mode = true, ChatMode }), NoTurn, nil},
		{"subscription: no trust", sub, on(func(s *State) error { return s.Trust(true) }),
			sub, nil, ErrNoTrust},
		{"subscription: a request left from an API key isn't approved", with(sub, func(s *State) { s.Requests = 1 }), on(func(s *State) error { return s.Approve("ann") }),
			with(sub, func(s *State) { s.Requests = 1 }), nil, ErrNoTrust},
		{"switched to a key: a teammate's request waits for the restart", onLogin, send(Post{By: "bob", MentionsAgent: true}),
			with(onLogin, func(s *State) { s.Requests = 1 }), Request, nil},
		{"switched to a key: trust waits for the restart", onLogin, on(func(s *State) error { return s.Trust(true) }),
			onLogin, nil, ErrOnLogin},
		{"switched to a key: trust left on waits too", with(onLogin, func(s *State) { s.Trusted = true }), send(Post{By: "bob", MentionsAgent: true}),
			with(onLogin, func(s *State) { s.Trusted, s.Requests = true, 1 }), Request, nil},
		{"switched to a key: approving waits for the restart", with(onLogin, func(s *State) { s.Requests = 1 }), on(func(s *State) error { return s.Approve("ann") }),
			with(onLogin, func(s *State) { s.Requests = 1 }), nil, ErrOnLogin},
		{"switched to a key: approving a suspended thread starts it on the key", with(onLogin, func(s *State) { s.Status, s.Requests = Suspended, 1 }), on(func(s *State) error { return s.Approve("ann") }),
			with(onLogin, func(s *State) { s.Status = Starting }), nil, nil},
		{"switched to a key: the idle environment restarts", onLogin, do((*State).MoveToKey),
			with(onLogin, func(s *State) { s.Status = Suspended }), nil, nil},
		{"switched to a key: a working one finishes its turn first", working(onLogin, 1), do((*State).MoveToKey),
			working(onLogin, 1), nil, nil},
		{"on the key already: no restart", idle, do((*State).MoveToKey),
			idle, nil, nil},
		{"on a subscription: no restart", sub, do((*State).MoveToKey),
			sub, nil, nil},
		{"owner approves a request", with(chat, func(s *State) { s.Requests = 2 }), on(func(s *State) error { return s.Approve("ann") }),
			with(working(chat, 1), func(s *State) { s.Requests = 1 }), nil, nil},
		{"approving while working queues the turn", with(working(idle, 1), func(s *State) { s.Requests = 1 }), on(func(s *State) error { return s.Approve("ann") }),
			working(idle, 2), nil, nil},
		{"approving resumes a suspended thread", with(idle, func(s *State) { s.Status, s.Requests = Suspended, 1 }), on(func(s *State) error { return s.Approve("ann") }),
			with(idle, func(s *State) { s.Status = Starting }), nil, nil},
		{"approving while starting waits, the request stays", with(idle, func(s *State) { s.Status, s.Requests = Starting, 1 }), on(func(s *State) error { return s.Approve("ann") }),
			with(idle, func(s *State) { s.Status, s.Requests = Starting, 1 }), nil, ErrNotReady},
		{"only the owner approves", with(idle, func(s *State) { s.Requests = 1 }), on(func(s *State) error { return s.Approve("bob") }),
			with(idle, func(s *State) { s.Requests = 1 }), nil, ErrForbidden},
		{"nothing to approve", idle, on(func(s *State) error { return s.Approve("ann") }),
			idle, nil, ErrNoRequest},
		{"owner declines a request", with(idle, func(s *State) { s.Requests = 1 }), on(func(s *State) error { return s.Decline("ann") }),
			idle, nil, nil},
		{"only the owner declines", with(idle, func(s *State) { s.Requests = 1 }), on(func(s *State) error { return s.Decline("bob") }),
			with(idle, func(s *State) { s.Requests = 1 }), nil, ErrForbidden},
		{"owner trusts teammates", idle, on(func(s *State) error { return s.Trust(true) }),
			with(idle, func(s *State) { s.Trusted = true }), nil, nil},
		{"owner mentioning a person switches to chat", idle, send(Post{By: "ann", MentionsUsers: true}),
			chat, NoTurn, nil},
		{"owner's review without the agent is a note", idle, send(Post{By: "ann", Review: true}),
			idle, NoTurn, nil},
		{"owner's review asking the agent starts turn", idle, send(Post{By: "ann", Review: true, MentionsAgent: true}),
			working(idle, 1), Run, nil},
		{"other user's review switches to chat", idle, send(Post{By: "bob", Review: true}),
			chat, NoTurn, nil},
		{"handing off an idle thread asks for a briefing", idle, func(s *State) (any, error) { return s.Offer("ann", "bob") },
			with(working(idle, 1), func(s *State) { s.HandoffTo = "bob" }), true, nil},
		{"handing off a paused thread doesn't wake it", with(idle, func(s *State) { s.Status = Suspended }), func(s *State) (any, error) { return s.Offer("ann", "bob") },
			with(idle, func(s *State) { s.Status, s.HandoffTo = Suspended, "bob" }), false, nil},
		{"only the owner hands off", idle, func(s *State) (any, error) { return s.Offer("bob", "bob") },
			idle, false, ErrForbidden},
		{"one handoff at a time", with(idle, func(s *State) { s.HandoffTo = "cy" }), func(s *State) (any, error) { return s.Offer("ann", "bob") },
			with(idle, func(s *State) { s.HandoffTo = "cy" }), false, ErrHandoff},
		{"not to oneself", idle, func(s *State) (any, error) { return s.Offer("ann", "ann") },
			idle, false, ErrHandoff},
		{"accepting makes the recipient the owner and restarts the environment",
			with(idle, func(s *State) { s.HandoffTo, s.Trusted, s.Requests = "bob", true, 1 }), on(func(s *State) error { return s.Accept("bob") }),
			State{OwnerID: "bob", Status: Starting, Mode: AgentMode, Requests: 1, APIKey: true, EnvAPIKey: true}, nil, nil},
		{"only the recipient accepts", with(idle, func(s *State) { s.HandoffTo = "bob" }), on(func(s *State) error { return s.Accept("ann") }),
			with(idle, func(s *State) { s.HandoffTo = "bob" }), nil, ErrForbidden},
		{"accepting waits for the briefing", with(working(idle, 1), func(s *State) { s.HandoffTo = "bob" }), on(func(s *State) error { return s.Accept("bob") }),
			with(working(idle, 1), func(s *State) { s.HandoffTo = "bob" }), nil, ErrBusy},
		{"adding a repository restarts the environment", with(idle, func(s *State) { s.Status = Suspended }), on(func(s *State) error { return s.Restart("ann") }),
			with(idle, func(s *State) { s.Status = Starting }), nil, nil},
		{"only the owner adds a repository", idle, on(func(s *State) error { return s.Restart("bob") }),
			idle, nil, ErrForbidden},
		{"a repository that failed its checkout is changed from the error", with(idle, func(s *State) { s.Status = Errored }), on(func(s *State) error { return s.Restart("ann") }),
			with(idle, func(s *State) { s.Status = Starting }), nil, nil},
		{"adding a repository waits for the turn", working(idle, 1), on(func(s *State) error { return s.Restart("ann") }),
			working(idle, 1), nil, ErrBusy},
		{"nothing to accept", idle, on(func(s *State) error { return s.Accept("bob") }),
			idle, nil, ErrNoHandoff},
		{"the recipient declines", with(idle, func(s *State) { s.HandoffTo = "bob" }), on(func(s *State) error { return s.Withdraw("bob") }),
			idle, nil, nil},
		{"the owner cancels", with(idle, func(s *State) { s.HandoffTo = "bob" }), on(func(s *State) error { return s.Withdraw("ann") }),
			idle, nil, nil},
		{"others can't withdraw it", with(idle, func(s *State) { s.HandoffTo = "bob" }), on(func(s *State) error { return s.Withdraw("cy") }),
			with(idle, func(s *State) { s.HandoffTo = "bob" }), nil, ErrForbidden},
		{"other user's review asking the agent needs approval", idle, send(Post{By: "bob", Review: true, MentionsAgent: true}),
			with(idle, func(s *State) { s.Requests = 1 }), Request, nil},
		{"owner in chat mode must mention agent", chat, send(Post{By: "ann"}),
			chat, NoTurn, nil},
		{"owner in chat mode mentioning agent starts turn", chat, send(Post{By: "ann", MentionsAgent: true}),
			working(chat, 1), Run, nil},
		{"prompt while working is queued", working(idle, 1), send(Post{By: "ann"}),
			working(idle, 2), Run, nil},
		{"a queued turn keeps it working", working(idle, 2), do(func(s *State) { s.EndTurn(0) }),
			working(idle, 1), nil, nil},
		{"a turn with a prompt folded into it ends both", working(idle, 2), do(func(s *State) { s.EndTurn(2) }),
			idle, nil, nil},
		{"chat while starting is fine", with(idle, func(s *State) { s.Status = Starting }), send(Post{By: "bob"}),
			with(chat, func(s *State) { s.Status = Starting }), NoTurn, nil},
		{"prompt while starting", with(idle, func(s *State) { s.Status = Starting }), send(Post{By: "ann"}),
			with(idle, func(s *State) { s.Status = Starting }), NoTurn, ErrNotReady},
		{"turn ended", working(idle, 1), do(func(s *State) { s.EndTurn(0) }),
			idle, nil, nil},
		{"env ready with initial prompt", with(idle, func(s *State) { s.Status = Starting }), func(s *State) (any, error) { return s.Ready(true, 0), nil },
			working(idle, 1), true, nil},
		{"env ready after reconnect", with(idle, func(s *State) { s.Status = Errored }), func(s *State) (any, error) { return s.Ready(false, 0), nil },
			idle, false, nil},
		{"env lost mid-turn", working(idle, 1), do((*State).Lose),
			with(idle, func(s *State) { s.Status = Errored }), nil, nil},
		{"env lost", idle, do((*State).Lose),
			with(idle, func(s *State) { s.Status = Errored }), nil, nil},
		{"setup fails while starting", with(idle, func(s *State) { s.Status = Starting }), do((*State).Lose),
			with(idle, func(s *State) { s.Status = Errored }), nil, nil},
		{"no prompt after failed setup", with(idle, func(s *State) { s.Status = Errored }), send(Post{By: "ann"}),
			with(idle, func(s *State) { s.Status = Errored }), NoTurn, ErrNotReady},
		{"retry", with(idle, func(s *State) { s.Status = Errored }), on(func(s *State) error { return s.Start("ann", Errored) }),
			with(idle, func(s *State) { s.Status = Starting }), nil, nil},
		{"idle thread suspends", idle, do((*State).Suspend),
			with(idle, func(s *State) { s.Status = Suspended }), nil, nil},
		{"working thread does not suspend", working(idle, 1), do((*State).Suspend),
			working(idle, 1), nil, nil},
		{"prompt resumes a suspended thread", with(idle, func(s *State) { s.Status = Suspended }), send(Post{By: "ann"}),
			with(idle, func(s *State) { s.Status = Starting }), Run, nil},
		{"chat in a suspended thread keeps it suspended", with(idle, func(s *State) { s.Status = Suspended }), send(Post{By: "bob"}),
			with(chat, func(s *State) { s.Status = Suspended }), NoTurn, nil},
		{"runner stopping during suspend is expected", with(idle, func(s *State) { s.Status = Suspended }), do((*State).Lose),
			with(idle, func(s *State) { s.Status = Suspended }), nil, nil},
		{"runner restarted mid-turn", working(idle, 2), func(s *State) (any, error) { return s.Ready(false, 0), nil },
			idle, false, nil},
		{"runner restarted mid-turn, with a prompt posted since", working(idle, 2), func(s *State) (any, error) { return s.Ready(false, 1), nil },
			working(idle, 1), false, nil},
		{"dying pod reporting ready is ignored", with(idle, func(s *State) { s.Status = Suspended }), func(s *State) (any, error) { return s.Ready(false, 0), nil },
			with(idle, func(s *State) { s.Status = Suspended }), false, nil},
		{"owner wakes a suspended thread", with(idle, func(s *State) { s.Status = Suspended }), on(func(s *State) error { return s.Start("ann", Suspended) }),
			with(idle, func(s *State) { s.Status = Starting }), nil, nil},
		{"others cannot wake it", with(idle, func(s *State) { s.Status = Suspended }), on(func(s *State) error { return s.Start("bob", Suspended) }),
			with(idle, func(s *State) { s.Status = Suspended }), nil, ErrForbidden},
	}
	for _, tt := range tests {
		got := tt.in
		out, err := tt.do(&got)
		if err != nil { // the caller drops the change
			got, out = tt.in, nil
		}
		if got != tt.want || err == nil && out != tt.out || !errors.Is(err, tt.err) {
			t.Errorf("%s: got %+v, %v, %v; want %+v, %v, %v", tt.name, got, out, err, tt.want, tt.out, tt.err)
		}
	}
}

func send(p Post) func(*State) (any, error) {
	return func(s *State) (any, error) { return s.Send(p) }
}

func on(f func(*State) error) func(*State) (any, error) {
	return func(s *State) (any, error) { return nil, f(s) }
}

func do(f func(*State)) func(*State) (any, error) {
	return func(s *State) (any, error) { f(s); return nil, nil }
}
