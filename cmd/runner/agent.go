package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"syscall"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/redact"
)

// settings are what claude runs with.
type settings struct{ model, effort, profile, session string }

// drive runs claude until the API is gone or claude exits by itself, starting
// it anew when its settings change.
func (r *runner) drive(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx) // stops claude, see claudeCmd
	defer cancel()
	perms := newPermissions()
	session := "" // of the claude before, which may have cleared it since the API sent its settings
	for first := true; ; first = false {
		running := *r.want.Load()
		claude, err := startClaude(ctx, running, session)
		if err != nil {
			r.notice("Could not start Claude Code: " + err.Error())
			return fmt.Errorf("%w: %w", errSetup, err)
		}
		a := &agent{claudeProc: claude, perms: perms}
		a.send = func(e *bandav1.Event) error {
			if e.GetTurnEnded() == nil {
				return r.event(e)
			}
			// The diff first: whoever sees the turn end sees its changes.
			if err := r.sendDiff(ctx); err != nil {
				return err
			}
			err := r.event(e)
			go r.push(ctx, true) // so the work also lives on origin
			return err
		}
		a.loggedOut = func() {
			if apiKey {
				r.notice("Claude Code rejected the API key. Set a new one in Settings, then retry.")
			} else {
				r.loginStatus(false)
				r.notice(loginHint("Claude Code rejected the login."))
			}
		}
		if l := perms.modeLine(); l != nil { // a new process starts in default mode
			a.write(l)
		}
		if first {
			err = r.send(message(&bandav1.Ready{NewSession: claude.newSession}))
		}
		if err == nil {
			err = r.relay(ctx, a, running)
		}
		// Every way out stops claude gracefully and waits for it: a kill in the
		// middle of a token refresh would log the user out everywhere. Closing
		// stdin makes it exit by itself; SIGTERM, still graceful, only if it doesn't.
		if err != nil {
			cancel()
		}
		t := time.AfterFunc(30*time.Second, func() { claude.cmd.Process.Signal(syscall.SIGTERM) })
		exit := a.stop()
		session = a.costs.session
		t.Stop()
		if ctx.Err() != nil {
			return err
		}
		log.Print("claude restarts, exit: ", exit)
	}
}

// relay passes commands to claude and its lines to the API until its settings
// changed and no turn is running: claude takes new flags only at start, and a
// turn is never cut short.
func (r *runner) relay(ctx context.Context, a *agent, running settings) error {
	for restart := false; !restart || a.pending > 0; {
		select {
		case <-ctx.Done():
			return nil
		case msg := <-r.cmds:
			var err error
			switch k := msg.Kind.(type) {
			case *bandav1.ConnectResponse_Prompt:
				err = a.prompt(k.Prompt)
			case *bandav1.ConnectResponse_Stop:
				err = a.interrupt()
			case *bandav1.ConnectResponse_AgentSettings:
				restart = *r.want.Load() != running
			case *bandav1.ConnectResponse_Permission:
				err = a.permission(k.Permission)
			}
			if err != nil {
				return err
			}
		case raw, ok := <-a.lines:
			if !ok {
				return fmt.Errorf("claude exited: %w", a.stop())
			}
			if err := a.handle(raw); err != nil {
				return err
			}
		}
	}
	return nil
}

// agent is one claude process and what its lines have said so far.
type agent struct {
	*claudeProc
	perms     *permissions
	send      func(*bandav1.Event) error
	loggedOut func()        // claude's login was rejected
	pending   int           // prompts written whose turn hasn't ended
	deltas    redact.Stream // of the reply that streams
	rejected  bool          // loggedOut was called in this turn
}

func (a *agent) prompt(p *bandav1.Prompt) error {
	a.pending++
	return a.write(userMessage(p))
}

func (a *agent) permission(c *bandav1.PermissionCommand) error {
	for _, l := range a.perms.apply(c) {
		if err := a.write(l); err != nil {
			return err
		}
	}
	return nil
}

// handle sends on what a line of claude's says and answers what it asks.
func (a *agent) handle(raw []byte) error {
	var l line
	if json.Unmarshal(raw, &l) != nil {
		return nil
	}
	if l.Type == "control_request" && l.Request.Subtype != "can_use_tool" { // never leave the CLI waiting
		return a.write(map[string]any{"type": "control_response", "response": map[string]any{"subtype": "error", "request_id": l.RequestID, "error": "not supported by Banda"}})
	}
	if l.Type == "system" && l.Subtype == "api_retry" && authErrors[l.Error] { // it would retry a bad login for minutes
		if a.rejected {
			return nil
		}
		a.rejected = true
		a.loggedOut()
		return a.interrupt()
	}
	if l.Type == "rate_limit_event" {
		// ponytail: logged, not mapped. Only a subscription session sends it and none has
		// been seen at a rejection yet (docs/research/claude-headless.md, Failures): map it to a
		// per-person limit once dogfooding captures one from the pod's log.
		log.Print("claude rate_limit_event: ", string(raw))
	}
	for _, e := range translate(l) {
		if te := e.GetTurnEnded(); te != nil {
			// The CLI folds prompts into a running turn, so a result can end several.
			te.Prompts = min(te.Prompts, int32(a.pending))
			a.pending -= int(te.Prompts)
			if l.SessionID != a.costs.session { // /clear
				te.NewSession, a.costs = l.SessionID, newCosts(l.SessionID, false)
			}
			te.CostUsd = a.costs.turn(te.CostUsd)
			a.rejected = false
			clear(a.perms.pending)
		}
		if r := e.GetPermissionRequested(); r != nil {
			if auto := a.perms.ask(r); auto != nil { // always allowed in this thread
				if err := a.write(auto); err != nil {
					return err
				}
				continue
			}
		}
		if r := e.GetPermissionResolved(); r != nil {
			delete(a.perms.pending, r.Id)
		}
		a.deltas.Event(e, append(secretValues(), tokenStarts...), clean)
		if d := e.GetAgentTextDelta(); d != nil && d.Text == "" {
			continue
		}
		if err := a.send(e); err != nil {
			return err
		}
		if m := a.perms.agentMode(e); m != nil {
			if err := a.send(m); err != nil {
				return err
			}
		}
	}
	return nil
}

// stop closes claude's stdin and waits for it to exit.
func (a *agent) stop() error {
	a.stdin.Close()
	for range a.lines {
	}
	err := a.cmd.Wait()
	if a.cmd.ProcessState.Exited() { // not killed
		a.costs.save()
	}
	return err
}

// readLines sends each line of out until it ends.
func readLines(out io.Reader) <-chan []byte {
	lines := make(chan []byte)
	go func() {
		defer close(lines)
		r := bufio.NewReaderSize(out, 1<<20)
		for {
			raw, err := r.ReadBytes('\n')
			if len(raw) > 0 {
				lines <- raw
			}
			if err != nil {
				return
			}
		}
	}()
	return lines
}
