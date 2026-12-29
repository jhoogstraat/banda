package api

import (
	"context"
	"fmt"
	"math"
	"strings"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// A handoff passes a thread to a teammate: its next turns run on their
// subscription with their secrets, so they must accept it. The branch,
// checkout and chat stay; Claude Code's transcript is on the old owner's
// Claude volume, so the new owner's session starts fresh from the
// conversation and the briefing the agent wrote for them.

func (s *Service) HandoffOffer(ctx context.Context, req *bandav1.HandoffOfferRequest) (*emptypb.Empty, error) {
	return &emptypb.Empty{}, s.offer(ctx, req.ThreadId, user(ctx), user(ctx), req.ToUserId, req.Note)
}

// offer offers thread id to the teammate `to` for its owner `by`, posted as
// actor: the owner, or their agent ("agent:<id>", through MCP), whose note is
// its briefing: the offer then gives no reason for lacking one.
func (s *Service) offer(ctx context.Context, id, by, actor, to, note string) error {
	note = strings.TrimSpace(note)
	names := s.names(ctx)
	if names[to] == "" {
		return connect.NewError(connect.CodeInvalidArgument, "no such teammate")
	}
	_, err := s.change(ctx, id, func(c *change) error {
		briefing, err := c.Offer(by, to)
		if err != nil {
			return err
		}
		offer := &bandav1.HandoffOffered{ToUserId: to, Note: note}
		c.emit(actor, offer)
		if briefing {
			return c.startTurn(by, &bandav1.Message{Text: briefingRequest(names, by, to, note)}, false)
		}
		if actor == by {
			offer.NoBriefing = map[thread.Status]string{thread.Working: "the agent is working", thread.Suspended: "the environment is paused",
				thread.Starting: "the environment is starting", thread.Errored: "the environment is unavailable"}[c.Status]
		}
		return nil
	})
	if err == nil {
		s.pokeInbox(to)
	}
	return err
}

// briefingRequest asks the agent, as the owner's last turn, to brief the
// teammate who takes the thread over.
func briefingRequest(names map[string]string, from, to, note string) string {
	text := fmt.Sprintf("%s is handing this thread over to %s. Your next turns run in a new Claude Code session for %s that gets this conversation, but not your tool calls. "+
		"Write a short briefing for %s: the state of the work, what's done, what's next and the open risks.", actorName(names, from), actorName(names, to), actorName(names, to), actorName(names, to))
	if note != "" {
		text += fmt.Sprintf(" %s's note for them: %s", actorName(names, from), note)
	}
	return text
}

func (s *Service) HandoffAnswer(ctx context.Context, req *bandav1.HandoffAnswerRequest) (*emptypb.Empty, error) {
	by := user(ctx)
	var before store.Thread
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		before = *c.Thread
		offers, err := c.tx.LatestOf(ctx, c.ID, math.MaxInt64, 1, "handoffOffered")
		if err != nil {
			return err
		}
		var offer *bandav1.Event
		if len(offers) > 0 {
			offer = offers[0]
		}
		if req.Accept {
			err = c.acceptHandoff(by, offer)
		} else {
			err = c.Withdraw(by) // its recipient declines it, or the owner cancels it
		}
		c.emit(by, &bandav1.HandoffResolved{OfferSeq: offer.GetSeq(), Accepted: req.Accept})
		return err
	})
	if err != nil {
		return nil, err
	}
	if req.Accept {
		s.park(ctx, req.ThreadId, "") // the old owner's snooze or settle
	}
	s.pokeInbox(before.OwnerID, before.HandoffTo)
	return &emptypb.Empty{}, nil
}

// acceptHandoff makes `by` the owner. The old pod's runner token stops working
// with that, not once the new environment gets its own.
func (c *change) acceptHandoff(by string, offer *bandav1.Event) error {
	from := *c.Thread
	if err := c.Accept(by); err != nil {
		return err
	}
	events, err := spoken(c.ctx, c.tx, c.ID)
	if err != nil {
		return err
	}
	st, err := c.tx.Settings(c.ctx, by, harness)
	if err != nil {
		return err
	}
	// The conversation holds every message so far, also one waiting for a start.
	c.PendingPrompt, c.PendingImages, c.PendingTeammate = handoffPrompt(c.names(), from, events, offer, by), nil, false
	c.DeliveredSeq = c.LastSeq + 1 // the event stored next
	c.AllowedTools = nil           // "always allow" was the old owner's choice, for their environment
	c.TeamIdentity = false         // the new owner's choice, as trust is
	c.APIKey = st.AuthMethod == "api_key"
	c.Handoffs++
	c.RunnerHash, c.SessionMoved = "", false // a new session on purpose: the prompt brings the conversation
	c.restart()
	return c.withdrawTurns()
}

// handoffPrompt is the new owner's first prompt: the thread, the conversation
// up to the offer, the briefing the agent wrote after it, and what was said
// since.
func handoffPrompt(names map[string]string, t store.Thread, events []*bandav1.Event, offer *bandav1.Event, to string) string {
	var said []*bandav1.Event
	var briefing []string
	for _, e := range events {
		if offer != nil && e.Seq > offer.Seq && e.GetAgentText() != nil {
			briefing = append(briefing, e.GetAgentText().Text)
		} else {
			said = append(said, e)
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, "This is Banda thread %s (%q) on branch %s. %s handed it over to %s, who you work for from now on. "+
		"This is a new Claude Code session: the checkout holds all the work so far. The conversation so far (people's messages and your replies, without tool calls):\n\n",
		t.ID, t.Title, t.Branch, actorName(names, t.OwnerID), actorName(names, to))
	b.WriteString(conversation(names, said))
	note := offer.GetHandoffOffered().GetNote()
	if strings.HasPrefix(offer.GetActor(), "agent:") { // the agent's own briefing
		briefing = append([]string{note}, briefing...)
	} else if note != "" {
		fmt.Fprintf(&b, "\n\n%s's note on the handover: %s", actorName(names, t.OwnerID), note)
	}
	if len(briefing) > 0 {
		fmt.Fprintf(&b, "\n\n---\n\nYour briefing for %s, written before the handover:\n\n%s", actorName(names, to), strings.Join(briefing, "\n\n"))
	}
	fmt.Fprintf(&b, "\n\n---\n\nTell %s in a line or two that you have the context, then wait for instructions.", actorName(names, to))
	return b.String()
}
