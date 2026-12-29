package api

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// change is a thread being changed: see Service.change.
type change struct {
	*store.Thread // the fields that are set are saved
	ctx           context.Context
	tx            *store.Store
	conn          *conn  // the thread's runner, or nil
	reason        string // for the status change, if it comes to one
	token         string // of the environment to start, see restart
	events        []*bandav1.Event
	tells         []*bandav1.ConnectResponse
}

// change is the only way to change a thread: it lets fn change it, or refuse
// to, and saves that with the events fn emits, all or nothing. Then, also when
// the caller went away meanwhile, watchers get the events, the runner what fn
// tells it, and the environment follows the status: a thread that became
// starting gets a new one, and one that became suspended has it paused.
//
// Changes of a thread run one after the other, until the watchers and the
// runner have theirs, so both see them in order. That is why fn must not wait:
// not for Kubernetes, not for the runner's answer, not for another thread's
// change, and in the database only through tx. What does wait comes after.
func (s *Service) change(ctx context.Context, id string, fn func(c *change) error) (store.Thread, error) {
	ctx = context.WithoutCancel(ctx)
	l := s.live(id)
	l.changing.Lock()
	var before thread.Status
	var c *change
	t, events, err := s.store.Update(ctx, id, func(tx *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
		before = t.Status
		c = &change{Thread: t, ctx: ctx, tx: tx, conn: s.connected(id)}
		if err := fn(c); err != nil {
			return nil, err
		}
		if c.Status != before {
			c.emit("system", &bandav1.StatusChanged{Status: statusToProto[c.Status], Reason: c.reason})
			if c.Status == thread.Starting && c.token == "" {
				c.restart()
			}
		}
		return c.events, nil
	})
	if err != nil {
		l.changing.Unlock()
		return t, err
	}
	if c.token != "" {
		s.detach(id, c.conn) // its pod is replaced
	}
	s.broadcast(id, events...)
	s.changed(t, events)
	for _, msg := range c.tells {
		if c.conn != nil && c.conn.send(msg) && msg.GetPrompt() != nil && !c.conn.ready {
			c.conn.queued++
		}
	}
	l.changing.Unlock()

	s.reportToParent(ctx, t, events)
	if c.token != "" {
		s.provision(ctx, id, c.token)
	} else if t.Status == thread.Suspended && before != thread.Suspended {
		go s.suspend(ctx, t) // may wait a minute for the last push
	}
	return t, nil
}

// logged logs what went wrong with a thread, if anything did, where there is
// no caller to tell, and reports whether it did.
func logged(what, thread string, err error) bool {
	if err != nil {
		slog.Error(what, "thread", thread, "err", err)
	}
	return err != nil
}

// post stores an event in thread id that changes nothing else.
func (s *Service) post(ctx context.Context, id, actor string, kind proto.Message) error {
	_, err := s.change(ctx, id, func(c *change) error { c.emit(actor, kind); return nil })
	return err
}

// emit stores an event of actor's; kind is the message of Event's oneof. Its
// seq and time are set once it is stored.
func (c *change) emit(actor string, kind proto.Message) *bandav1.Event {
	e := event(actor, kind)
	c.events = append(c.events, e)
	return e
}

// tell sends the runner a message, if one is connected.
func (c *change) tell(msg *bandav1.ConnectResponse) { c.tells = append(c.tells, msg) }

func event(actor string, kind proto.Message) *bandav1.Event {
	return setKind(&bandav1.Event{Actor: actor}, kind)
}

// ephemeral is an event that is shown but never stored.
func ephemeral(id, actor string, kind proto.Message) *bandav1.Event {
	e := event(actor, kind)
	e.ThreadId, e.Time = id, timestamppb.Now()
	return e
}

func command(kind proto.Message) *bandav1.ConnectResponse {
	return setKind(&bandav1.ConnectResponse{}, kind)
}

// setKind sets the field of msg's oneof that holds messages like kind. No two
// do, but for the Empty ones, which are set by name.
func setKind[M proto.Message](msg M, kind proto.Message) M {
	m := msg.ProtoReflect()
	fields := m.Descriptor().Oneofs().ByName("kind").Fields()
	for i := range fields.Len() {
		if fields.Get(i).Message() == kind.ProtoReflect().Descriptor() {
			m.Set(fields.Get(i), protoreflect.ValueOfMessage(kind.ProtoReflect()))
			return msg
		}
	}
	panic(fmt.Sprintf("%T is no kind of %T", kind, msg))
}

// lose: the environment is gone, and with it the turns but the kept ones, whose
// prompt waits for the next one. reason says why on the status change.
func (c *change) lose(kept int, reason string) {
	c.loseTurns(kept)
	c.State.Lose()
	c.reason = reason
}

// loseTurns reports the turns a thread loses with its claude process, but the
// kept ones: a notice, and a failed turn end, which its parent hears of.
func (c *change) loseTurns(kept int) bool {
	n := c.Turns - kept
	if c.Status != thread.Working || n < 1 {
		return false
	}
	text := "The agent stopped in the middle of a turn: the turn was lost"
	if n == 2 {
		text += ", and 1 prompt queued behind it"
	} else if n > 2 {
		text += fmt.Sprintf(", and %d prompts queued behind it", n-1)
	}
	c.emit("system", &bandav1.Notice{Text: text + ". Post again what is still needed."})
	c.emit("system", &bandav1.TurnEnded{IsError: true, Error: "the agent stopped mid-turn"})
	return true
}

// Why an environment was lost, on its status change and the team board.
const (
	reasonDisconnected = "Lost the environment: its runner disconnected (the pod crashed, restarted or was deleted)"
	reasonUnreachable  = "Lost the environment: its runner was gone when a prompt was sent"
	reasonProvision    = "Couldn't create the environment"
)

// restart has a new environment started for the thread, in place of the one it
// has. The old pod can't act for the thread from now on: the new one gets a
// runner token of its own, of which only the hash is kept.
func (c *change) restart() {
	c.token = rand.Text()
	// The login decides on the Claude config dir, which holds the session. The
	// runner alone can't tell: moving back, it finds the session as it was.
	c.SessionMoved = c.SessionMoved || c.RunnerHash != "" && c.EnvAPIKey != c.APIKey
	c.RunnerHash, c.EnvAPIKey, c.EnvStartedAt = store.TokenHash(c.token), c.APIKey, time.Now()
	c.EnvDeleteAt, c.EnvDeleted, c.EnvPushed = nil, false, false
}

// names maps user ids to display names.
func (c *change) names() map[string]string { return names(c.ctx, c.tx) }

func names(ctx context.Context, st *store.Store) map[string]string {
	users, _ := st.Users(ctx)
	m := map[string]string{}
	for _, u := range users {
		m[u.ID] = u.Name
	}
	return m
}
