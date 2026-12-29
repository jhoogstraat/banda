package api

import (
	"context"
	"crypto/rand"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/redact"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/tunnel"
)

// live is what the API knows of a thread, or of a user's login environment
// (see loginKey), only while it runs.
type live struct {
	changing sync.Mutex // held by change
	// env is held while Kubernetes is told about the environment, so that what
	// it is told last fits the thread. Taken before changing, never after.
	env sync.Mutex

	// The rest is guarded by Service.mu.
	conn     *conn
	watchers map[*threadWatcher]struct{}
	started  time.Time // when the start that watchStart looks at began
	waiting  string    // what a starting pod waits on, as lists show it (showWaiting)
	// parked is how the owner put the thread away, "snoozed" or "settled", until
	// it is suspended for it (see rest).
	// ponytail: an API restart forgets it; the idle sweep still suspends the thread.
	parked string
	// noTokens is why its owner gets no identity tokens, as the chat was told (pushIdTokens).
	noTokens string
	// preview is closed when the runner comes or goes, or reports other ports
	// (see PreviewWatch).
	preview  chan struct{}
	terminal time.Time // when a login environment last had a terminal
}

// live returns the thread's.
// ponytail: never removed, a few hundred bytes per thread used since the start.
func (s *Service) live(id string) *live {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.liveLocked(id)
}

func (s *Service) liveLocked(id string) *live {
	l := s.lives[id]
	if l == nil {
		l = &live{watchers: map[*threadWatcher]struct{}{}}
		s.lives[id] = l
	}
	return l
}

var errNotRunning = connect.NewError(connect.CodeFailedPrecondition, "the environment is not running")

// conn is a runner's connection. Everything that needs that runner ends with it.
type conn struct {
	out  chan *bandav1.ConnectResponse
	done chan struct{}
	end  sync.Once
	// tunnels carries the preview's connections into the pod.
	tunnels *tunnel.Mux
	asks    sync.Map // request id -> chan *bandav1.ConnectRequest, see ask
	// audiences: the team's identity token audiences changed (pushIdTokens).
	audiences signal

	// Guarded by Service.mu: what listens in the pod, and the terminal open in it, if any.
	ports []*bandav1.PreviewPort
	term  chan *bandav1.TerminalOutput

	// ready: its claude takes prompts. Before, it keeps the queued ones it got
	// for it. Both are guarded by live.changing.
	ready  bool
	queued int
	// Only the receive loop uses these: the ports this connection reported so far
	// (nil before the first report), and what holds back a credential cut in two
	// (redactRunner).
	seen   map[uint32]bool
	deltas redact.Stream
}

func newConn() *conn {
	c := &conn{out: make(chan *bandav1.ConnectResponse, 16), done: make(chan struct{}), audiences: make(signal, 1)}
	c.tunnels = tunnel.NewMux(func(t *bandav1.HttpTunnel) error {
		if !c.send(command(t)) {
			return errNotRunning
		}
		return nil
	})
	return c
}

func (c *conn) close() {
	c.end.Do(func() {
		close(c.done)
		c.tunnels.CloseAll()
	})
}

// send hands msg to the runner, and reports whether it took it. One that takes
// nothing for 10 seconds is as good as gone: its connection ends.
func (c *conn) send(msg *bandav1.ConnectResponse) bool {
	select {
	case <-c.done:
		return false
	default:
	}
	select {
	case c.out <- msg:
		return true
	case <-c.done:
	case <-time.After(10 * time.Second):
		c.close()
	}
	return false
}

// ask sends msg and waits for the runner's answer, until ctx or the connection ends.
func (c *conn) ask(ctx context.Context, msg *bandav1.ConnectResponse) (*bandav1.ConnectRequest, error) {
	msg.RequestId = rand.Text()
	answer := make(chan *bandav1.ConnectRequest, 1)
	c.asks.Store(msg.RequestId, answer)
	defer c.asks.Delete(msg.RequestId)
	if !c.send(msg) {
		return nil, errNotRunning
	}
	select {
	case res := <-answer:
		return res, nil
	case <-c.done:
		return nil, errNotRunning
	case <-ctx.Done():
		return nil, connect.NewError(connect.CodeDeadlineExceeded, "the environment did not answer")
	}
}

// answered hands an answer to the ask that waits for it, if any.
func (c *conn) answered(msg *bandav1.ConnectRequest) {
	if answer, ok := c.asks.LoadAndDelete(msg.RequestId); ok {
		answer.(chan *bandav1.ConnectRequest) <- msg
	}
}

// answers reports whether the runner answers a ping within 5 seconds.
func (c *conn) answers(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, err := c.ask(ctx, &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_Ping{Ping: &emptypb.Empty{}}})
	return err == nil
}

// connected is the runner connected for id, or nil.
func (s *Service) connected(id string) *conn {
	s.mu.Lock()
	defer s.mu.Unlock()
	if l := s.lives[id]; l != nil {
		return l.conn
	}
	return nil
}

// send reports false if no runner is connected for id, or it takes no commands.
func (s *Service) send(id string, msg *bandav1.ConnectResponse) bool {
	c := s.connected(id)
	return c != nil && c.send(msg)
}

// attach makes c id's runner in place of old, unless another came in between.
// For a thread, call it and detach only in its change.
func (s *Service) attach(id string, old, c *conn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.liveLocked(id)
	if l.conn != old {
		return false
	}
	l.conn = c
	l.previewChanged()
	if old != nil {
		go old.close()
	}
	return true
}

// detach ends the connection c and reports whether it was still id's.
func (s *Service) detach(id string, c *conn) bool {
	if c == nil {
		return false
	}
	c.close()
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.liveLocked(id)
	if l.conn != c {
		return false
	}
	l.conn = nil
	l.waiting = ""
	l.previewChanged()
	return true
}

// previewChanged wakes the thread's PreviewWatch streams. Callers hold Service.mu.
func (l *live) previewChanged() {
	if l.preview != nil {
		close(l.preview)
		l.preview = nil
	}
}

// runners are the connected runners, by thread id; login environments' too, by their loginKey.
func (s *Service) runners() map[string]*conn {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string]*conn{}
	for id, l := range s.lives {
		if l.conn != nil {
			out[id] = l.conn
		}
	}
	return out
}

// isLogin tells a login environment's key from a thread's id.
func isLogin(id string) bool { return strings.HasPrefix(id, sandbox.LoginPrefix) }

// signal wakes a loop that waits for it; waking twice is waking once.
type signal chan struct{}

func (s signal) wake() {
	select {
	case s <- struct{}{}:
	default:
	}
}

// threadWatcher is one WatchThread stream.
type threadWatcher struct {
	user   string
	events chan *bandav1.Event
	behind signal // an event didn't fit into events
	dirty  signal // the thread may have changed, for this user
}

// watch subscribes to a thread's events as user. Everyone, the new watcher
// included, then gets the current presence.
func (s *Service) watch(id, user string) *threadWatcher {
	w := &threadWatcher{user, make(chan *bandav1.Event, s.WatchBuffer), make(signal, 1), make(signal, 1)}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.liveLocked(id).watchers[w] = struct{}{}
	s.broadcastLocked(id, []*bandav1.Event{s.presence(id)})
	s.presenceChanged()
	return w
}

func (s *Service) unwatch(id string, w *threadWatcher) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.liveLocked(id).watchers, w)
	if slices.Contains(s.present(id), w.user) {
		return // another tab of the same user is still here
	}
	s.broadcastLocked(id, []*bandav1.Event{s.presence(id)})
	s.presenceChanged()
}

// present are the users with the thread open, sorted. Callers hold mu.
func (s *Service) present(id string) []string {
	users := map[string]bool{}
	if l := s.lives[id]; l != nil {
		for w := range l.watchers {
			users[w.user] = true
		}
	}
	return slices.Sorted(maps.Keys(users))
}

// presence is the ephemeral PresenceChanged event for a thread. Callers hold mu.
func (s *Service) presence(id string) *bandav1.Event {
	return ephemeral(id, "system", &bandav1.PresenceChanged{UserIds: s.present(id)})
}

// broadcast fans events out. A watcher that cannot keep up misses them and
// catches up from the store.
// ponytail: in-memory fan-out, single API replica; Postgres LISTEN/NOTIFY for more.
func (s *Service) broadcast(id string, events []*bandav1.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.inboxChanged(id, events)
	s.broadcastLocked(id, events)
}

func (s *Service) broadcastLocked(id string, events []*bandav1.Event) {
	l := s.lives[id]
	if l == nil {
		return
	}
	changed := slices.ContainsFunc(events, changesThread)
	for w := range l.watchers {
		for _, e := range events {
			select {
			case w.events <- e:
			default:
				w.behind.wake()
			}
		}
		if changed {
			w.dirty.wake()
		}
	}
}

// changesThread: a stored event may come with a change of the thread, unless
// it is one of the many of a running turn.
func changesThread(e *bandav1.Event) bool {
	switch e.Kind.(type) {
	case *bandav1.Event_AgentText, *bandav1.Event_AgentThinking, *bandav1.Event_ToolCall, *bandav1.Event_ToolResult,
		*bandav1.Event_PlanChanged, *bandav1.Event_SlashCommands:
		return false
	}
	return e.Seq != 0
}
