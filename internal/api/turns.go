package api

import (
	"context"
	"strings"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/thread"
)

func (s *Service) SendMessage(ctx context.Context, req *bandav1.SendMessageRequest) (*emptypb.Empty, error) {
	m := req.Message
	if m == nil || strings.TrimSpace(m.Text) == "" && len(m.Review) == 0 && len(m.Attachments) == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "message text is required")
	}
	for _, c := range m.Review {
		if c.Path == "" || strings.TrimSpace(c.Body) == "" || c.StartLine < 1 || c.EndLine < c.StartLine {
			return nil, connect.NewError(connect.CodeInvalidArgument, "a review comment needs a path, lines and text")
		}
	}
	by, id := user(ctx), req.ThreadId
	if err := s.checkAttachments(ctx, m, by, id); err != nil {
		return nil, err
	}
	// An agent posting through MCP (as "agent:<thread>") acts for its
	// thread's owner: e.g. a sub-thread handed to a teammate no longer wakes
	// its parent without the parent's owner.
	agentOwner, agentShared := "", false
	if src, ok := strings.CutPrefix(by, "agent:"); ok {
		t, err := s.store.Get(ctx, src)
		if err != nil {
			return nil, err
		}
		// Its turn may be a teammate's: it can't start one on a subscription.
		agentOwner, agentShared = t.OwnerID, t.APIKey || t.EnvAPIKey
	}

	var posted *bandav1.Event
	_, err := s.change(ctx, id, func(c *change) error {
		mode, onKey := c.Mode, c.TeammateTurns()
		ownersAgent := agentOwner == c.OwnerID && (!agentShared || onKey)
		turn, err := c.Send(thread.Post{By: by, MentionsAgent: m.MentionsAgent, MentionsUsers: len(m.MentionedUserIds) > 0,
			OwnersAgent: ownersAgent, Review: len(m.Review) > 0})
		if err != nil {
			return err
		}
		// On a key with the environment still on the login the post is a turn
		// request instead.
		m.Proposal = turn == thread.NoTurn && m.MentionsAgent && !onKey && by != c.OwnerID &&
			(!strings.HasPrefix(by, "agent:") || agentOwner == c.OwnerID && !ownersAgent)
		// Chat between people never reaches the agent; only its proposals and
		// posts that start a turn (or another agent's MCP note) are distinct from it.
		m.TeamOnly = turn == thread.NoTurn && !m.Proposal && !strings.HasPrefix(by, "agent:")
		m.ModelSwitch = nil
		if turn == thread.Run {
			m.ModelSwitch = c.modelSwitch()
		}
		if turn == thread.Request {
			posted = c.emit(by, &bandav1.TurnRequest{Message: m})
		} else {
			posted = c.emit(by, m)
		}
		if c.Mode != mode { // the chat says who switched it and why
			why := "posted"
			if by == c.OwnerID {
				why = "mentioned someone"
			}
			c.emit(by, &bandav1.ModeChanged{Mode: modeToProto[c.Mode], Reason: why})
		}
		if turn == thread.Run {
			return c.startTurn(by, m, by != c.OwnerID && agentOwner != c.OwnerID)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	logged("store mentions", id, s.store.Mention(ctx, id, posted.Seq, by, m.MentionedUserIds))
	if !strings.HasPrefix(by, "agent:") { // an agent posting through MCP has no inbox
		logged("mark read", id, s.store.MarkRead(ctx, by, id)) // posting means having read it
	}
	s.touched(id, append(m.MentionedUserIds, by)...)
	return &emptypb.Empty{}, nil
}

// prompt is what the agent is told: its text, its images (attachment ids) and
// whether it holds a teammate's turn.
type prompt struct {
	text     string
	images   []string
	teammate bool
	moved    bool // its session had moved, see run
}

// startTurn prompts the agent for the turn by `by` that m starts and the state
// machine allowed, with what the agent hasn't seen of the thread before the
// events emitted so far.
func (c *change) startTurn(by string, m *bandav1.Message, teammate bool) error {
	unseen, texts, err := c.unseen(m)
	if err != nil {
		return err
	}
	text, images := agentPrompt(c.OwnerID, c.names(), unseen, by, m, texts)
	c.DeliveredSeq = c.LastSeq + int64(len(c.events))
	return c.run(prompt{text: text, images: images, teammate: teammate})
}

// modelSwitch returns how the model and effort differ from those of the last
// message that started a turn, for the one that has just started one, or nil. A
// prompt that joins a running turn runs as that turn does (the runner restarts
// claude only between turns), so the switch is left to the next one.
func (c *change) modelSwitch() *bandav1.ModelSwitch {
	if c.Turns > 1 {
		return nil
	}
	s := &bandav1.ModelSwitch{FromModel: c.RanModel, FromEffort: c.RanEffort, ToModel: c.Model, ToEffort: c.Effort}
	c.RanModel, c.RanEffort = c.Model, c.Effort
	if s.FromModel == "" || s.FromModel == s.ToModel && s.FromEffort == s.ToEffort {
		return nil
	}
	return s
}

// unseen are the events the agent hasn't been told of, and the text files that
// those it sees and m attach.
func (c *change) unseen(m *bandav1.Message) ([]*bandav1.Event, map[string]string, error) {
	events, err := c.tx.EventsOf(c.ctx, c.ID, c.DeliveredSeq, promptKinds...)
	if err != nil {
		return nil, nil, err
	}
	var msgs []*bandav1.Message
	for _, e := range events {
		if msg := e.GetMessage(); msg != nil && agentSeesUnseen(e.Actor, msg) {
			msgs = append(msgs, msg)
		}
	}
	if m != nil {
		msgs = append(msgs, m)
	}
	texts, err := textAttachments(c.ctx, c.tx, msgs)
	return events, texts, err
}

// run hands p to the runner. Without one the environment is paused, or gone:
// the prompt is kept for the next runner, which gets it once it is ready, if
// it may run a teammate's turn.
func (c *change) run(p prompt) error {
	if c.Status != thread.Working || c.conn == nil || c.conn.ctx.Err() != nil {
		c.keep(p)
		return nil
	}
	p.moved = c.SessionMoved
	kept := p
	c.asked = &kept
	if c.SessionMoved { // it knows nothing of the thread, or not its latest turns
		c.SessionMoved = false
		events, err := spoken(c.ctx, c.tx, *c.Thread)
		if err != nil {
			return err
		}
		p.text = newSession("This thread moved to a new Claude Code session: the checkout holds all the work so far. The conversation so far (people's messages and your replies):",
			c.names(), events, p.text)
	}
	files, err := c.tx.Attachments(c.ctx, lastImages(p.images), true)
	if err != nil {
		return err
	}
	msg := &bandav1.Prompt{Text: p.text}
	for _, f := range files {
		msg.Images = append(msg.Images, &bandav1.AttachmentImage{MediaType: f.MediaType, Data: f.Data})
	}
	c.tell(command(msg))
	return nil
}

// keep has p wait for the next runner.
func (c *change) keep(p prompt) {
	c.PendingPrompt = strings.TrimSpace(c.PendingPrompt + "\n\n" + p.text)
	c.PendingImages = lastImages(append(c.PendingImages, p.images...))
	c.PendingTeammate = c.PendingTeammate || p.teammate
	c.SessionMoved = c.SessionMoved || p.moved
	if c.Status == thread.Working {
		c.lose(1, reasonUnreachable)
	}
}

// ResolveTurn approves or declines a turn request. An approved one runs as
// the requester's turn.
func (s *Service) ResolveTurn(ctx context.Context, req *bandav1.ResolveTurnRequest) (*emptypb.Empty, error) {
	by, seq := user(ctx), req.RequestSeq
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		answer := c.Decline
		if req.Approve {
			answer = c.Approve
		}
		if err := answer(by); err != nil {
			return err
		}
		events, err := c.tx.EventsOf(ctx, c.ID, seq-1, "turnRequest", "turnRequestResolved")
		if err != nil {
			return err
		}
		r := openRequest(events, seq)
		if r == nil {
			return thread.ErrNoRequest
		}
		resolved := &bandav1.TurnRequestResolved{RequestSeq: seq, Approved: req.Approve, Note: strings.TrimSpace(req.Note)}
		c.emit(by, resolved)
		if req.Approve {
			resolved.ModelSwitch = c.modelSwitch()
			return c.startTurn(r.Actor, r.GetTurnRequest().GetMessage(), true)
		}
		return nil
	})
	return &emptypb.Empty{}, err
}

// openRequest returns the TurnRequest event at seq if no later event
// resolved it.
func openRequest(events []*bandav1.Event, seq int64) *bandav1.Event {
	var r *bandav1.Event
	for _, e := range events {
		if e.Seq == seq && e.GetTurnRequest() != nil {
			r = e
		}
		if e.GetTurnRequestResolved().GetRequestSeq() == seq {
			return nil
		}
	}
	return r
}

// lastImages keeps the latest maxPromptImages of a prompt's images.
func lastImages(ids []string) []string {
	return ids[max(0, len(ids)-maxPromptImages):]
}

// messages are the posted messages among events.
func messages(events []*bandav1.Event) []*bandav1.Message {
	var out []*bandav1.Message
	for _, e := range events {
		if m := e.GetMessage(); m != nil {
			out = append(out, m)
		}
	}
	return out
}

// withdrawTurns withdraws the thread's open turn requests, with a line saying
// why, and turns its trust off if it runs on its owner's subscription, so only
// they run the agent. Trust stays off if they switch back.
func (c *change) withdrawTurns() error {
	if c.APIKey {
		return nil
	}
	c.Trusted = false
	if c.Requests == 0 {
		return nil
	}
	events, err := c.tx.EventsOf(c.ctx, c.ID, 0, "turnRequest", "turnRequestResolved")
	if err != nil {
		return err
	}
	note := actorName(c.names(), c.OwnerID) + " runs the agent on their Claude subscription now, so only they can. Fork to run it on yours."
	for _, e := range events {
		if e.GetTurnRequest() != nil && openRequest(events, e.Seq) != nil { // ponytail: quadratic in requests, a handful
			c.emit("system", &bandav1.TurnRequestResolved{RequestSeq: e.Seq, Note: note})
		}
	}
	c.Requests = 0
	return nil
}
