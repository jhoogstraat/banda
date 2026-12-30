package api

import (
	"context"
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// merged keeps a list as the web and the phone do.
type merged struct {
	mu        sync.Mutex
	got       []*bandav1.WatchThreadsResponse
	threads   map[string]*bandav1.Thread
	decisions *bandav1.Decisions
	login     bool
	users     []*bandav1.User
}

func (c *merged) take(res *bandav1.WatchThreadsResponse) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.got = append(c.got, res)
	if res.All {
		c.threads = map[string]*bandav1.Thread{}
	}
	for _, t := range res.Threads {
		c.threads[t.Id] = t
	}
	for _, id := range res.Gone {
		delete(c.threads, id)
	}
	if res.Decisions != nil {
		c.decisions = res.Decisions
	}
	if res.LoginNeeded != nil {
		c.login = *res.LoginNeeded
	}
	if res.Users != nil {
		c.users = res.Users
	}
	return nil
}

// differs is where c isn't what a client that connects now gets, or "".
func (c *merged) differs(t *testing.T, s *Service, w list) string {
	t.Helper()
	res, err := s.news(t.Context(), &list{user: w.user, team: w.team, all: true})
	if err != nil {
		t.Fatal(err)
	}
	fresh := &merged{}
	fresh.take(res)
	c.mu.Lock()
	defer c.mu.Unlock()
	switch {
	case !maps.EqualFunc(c.threads, fresh.threads, func(a, b *bandav1.Thread) bool { return proto.Equal(a, b) }):
		return fmt.Sprintf("threads %v\nwant %v", c.threads, fresh.threads)
	case !proto.Equal(c.decisions, fresh.decisions):
		return fmt.Sprintf("decisions %v\nwant %v", c.decisions, fresh.decisions)
	case c.login != fresh.login:
		return fmt.Sprintf("login needed %v", c.login)
	case !equal(c.users, fresh.users):
		return fmt.Sprintf("users %v\nwant %v", c.users, fresh.users)
	}
	return ""
}

func eventually(t *testing.T, what func() string) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		bad := what()
		if bad == "" {
			return
		}
		if time.Now().After(end) {
			t.Fatal(bad)
		}
	}
}

func follow(t *testing.T, s *Service, w list) *merged {
	c := &merged{}
	go s.follow(t.Context(), &w, c.take)
	eventually(t, func() string {
		c.mu.Lock()
		defer c.mu.Unlock()
		if len(c.got) == 0 {
			return "no first message"
		}
		return ""
	})
	return c
}

// Whatever people and agents do, everyone's lists end up as a fresh one, by the
// changes alone: here no full read repairs them.
func TestListsFollow(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive = time.Hour
	people := []string{"alice", "bob", "carol"}
	for _, u := range people {
		if err := s.store.SetUser(t.Context(), u, nil); err != nil {
			t.Fatal(err)
		}
		if err := s.store.SetAuthMethod(t.Context(), u, harness, "api_key", true); err != nil {
			t.Fatal(err)
		}
	}
	var ids []string
	for i := range 6 {
		id := fmt.Sprint("t", i)
		ids = append(ids, id)
		th := store.Thread{ID: id, State: thread.State{OwnerID: people[i%2], Status: thread.AwaitingInput, EnvAPIKey: true}}
		if i > 3 {
			th.ParentID = "t0"
		}
		put(t, s, th)
	}
	seed := uint64(time.Now().UnixNano())
	rnd := rand.New(rand.NewPCG(seed, 0))
	any := func(of []string) string { return of[rnd.IntN(len(of))] }
	var watching []list
	for _, u := range people {
		watching = append(watching, list{user: u}, list{user: u, team: true})
	}
	clients := make([]*merged, len(watching))
	for i, w := range watching {
		clients[i] = follow(t, s, w)
	}

	done := map[string]int{}
	for i := range 150 {
		id, u := any(ids), any(people)
		var what string
		th, err := s.store.Get(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		if rnd.IntN(2) == 0 {
			u = th.OwnerID // who may do most
		}
		ctx := WithUser(t.Context(), u)
		switch rnd.IntN(12) {
		case 0:
			what = "post"
			_, err = s.SendMessage(ctx, &bandav1.SendMessageRequest{ThreadId: id, Message: &bandav1.Message{Text: "hi"}})
		case 1:
			what = "mention"
			_, err = s.SendMessage(ctx, &bandav1.SendMessageRequest{ThreadId: id, Message: &bandav1.Message{Text: "hi", MentionedUserIds: []string{any(people)}}})
		case 2:
			what = "request a turn"
			_, err = s.SendMessage(ctx, &bandav1.SendMessageRequest{ThreadId: id, Message: &bandav1.Message{Text: "go", MentionsAgent: true}})
		case 3:
			what = "settle"
			_, err = s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: id, Settled: new(rnd.IntN(2) == 0)})
		case 4:
			what = "snooze"
			_, err = s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: id, SnoozedUntil: timestamppb.New(time.Now().Add(time.Duration(rnd.IntN(3)-1) * time.Hour))})
		case 5:
			what = "read"
			_, err = s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: id, Read: true})
		case 6:
			what = "rename"
			_, err = s.UpdateThread(ctx, &bandav1.UpdateThreadRequest{ThreadId: id, Title: new(fmt.Sprint("title ", i))})
		case 7:
			what = "trust"
			_, err = s.UpdateThread(ctx, &bandav1.UpdateThreadRequest{ThreadId: id, Trusted: new(rnd.IntN(2) == 0)})
		case 8:
			what = "offer"
			_, err = s.HandoffOffer(ctx, &bandav1.HandoffOfferRequest{ThreadId: id, ToUserId: any(people)})
		case 9:
			what = "answer the offer"
			_, err = s.HandoffAnswer(ctx, &bandav1.HandoffAnswerRequest{ThreadId: id, Accept: rnd.IntN(2) == 0})
		case 10:
			what = "ask"
			_, err = s.change(ctx, id, func(c *change) error {
				if len(c.Permissions) > 0 {
					c.Permissions = nil
					c.emit("system", &bandav1.PermissionResolved{Id: "p"})
					return nil
				}
				c.Permissions = map[string]string{"p": "Bash"}
				c.emit("agent", &bandav1.PermissionRequested{Id: "p", ToolName: "Bash"})
				return nil
			})
		case 11:
			what = "look"
			w := s.watch(id, u)
			if rnd.IntN(2) == 0 {
				s.unwatch(id, w)
			}
		}
		if connect.CodeOf(err) == connect.CodeUnknown && err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		if err == nil {
			done[what]++
		}
	}
	if len(done) < 10 { // an offer, and an answer to it, may not come up
		t.Errorf("seed %d did only %v", seed, done)
	}
	for i, w := range watching {
		eventually(t, func() string {
			if bad := clients[i].differs(t, s, w); bad != "" {
				return fmt.Sprintf("seed %d, %s's list (team: %v): %s", seed, w.user, w.team, bad)
			}
			return ""
		})
	}
}

// A change reaches the lists it shows in, and only what changed is sent.
func TestListsSendChangesOnly(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive = time.Hour
	for _, id := range []string{"a", "b"} {
		put(t, s, store.Thread{ID: id, State: thread.State{Status: thread.AwaitingInput}})
	}
	alice, bob := follow(t, s, list{user: "alice"}), follow(t, s, list{user: "bob"})
	if err := s.post(t.Context(), "a", "alice", &bandav1.Notice{Text: "x"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, func() string { return alice.differs(t, s, list{user: "alice"}) })
	alice.mu.Lock()
	last := alice.got[len(alice.got)-1]
	alice.mu.Unlock()
	if last.All || len(last.Threads) != 1 || last.Threads[0].Id != "a" || last.Decisions != nil || last.LoginNeeded != nil || last.Users != nil {
		t.Errorf("alice got %v", last)
	}
	bob.mu.Lock()
	defer bob.mu.Unlock()
	if len(bob.got) != 1 {
		t.Errorf("bob got %v", bob.got)
	}
}

// Who has the thread open is part of what goes on in it, once however many tabs.
func TestPresence(t *testing.T) {
	s := New(nil, nil)
	here := func(want ...string) {
		t.Helper()
		if got := s.goingOn("t").PresentUserIds; !slices.Equal(got, want) {
			t.Errorf("%v are here, want %v", got, want)
		}
	}
	alice := s.watch("t", "alice")
	<-alice.dirty
	bobs := []*threadWatcher{s.watch("t", "bob"), s.watch("t", "bob")}
	<-alice.dirty // a waiting viewer hears of it
	here("alice", "bob")
	s.unwatch("t", bobs[0])
	here("alice", "bob")
	s.unwatch("t", bobs[1])
	here("alice")
	s.unwatch("t", alice)
	here()
}

// An empty message is a keepalive, so a list without threads has to say so, and
// a stream says nothing twice.
func TestKeepalives(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive = 100 * time.Millisecond
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	c := client(t, s, "alice")
	for _, team := range []bool{false, true} {
		stream, err := c.WatchThreads(ctx, &bandav1.WatchThreadsRequest{Team: team})
		if err != nil {
			t.Fatal(err)
		}
		said := false
		for quiet := 0; quiet < 2; {
			res, err := stream.Receive()
			if err != nil {
				t.Fatal(err)
			}
			switch {
			case proto.Size(res) == 0:
				if said {
					quiet++
				}
			case said || !res.All:
				t.Errorf("team: %v, again or not all: %v", team, res)
			default:
				said = true
			}
		}
	}
}

// A board's row says how many threads change its files and names the newest of
// them, which follows those threads by the changes alone.
func TestBoardOverlaps(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive, s.OverlapWindow = time.Hour, time.Hour
	diff := func(id, path string) {
		t.Helper()
		if _, err := s.change(t.Context(), id, func(c *change) error {
			_, err := c.tx.SetDiff(c.ctx, c.Thread, "diff --git a/"+path+" b/"+path+"\n")
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 6 {
		id := fmt.Sprint("t", i)
		put(t, s, store.Thread{ID: id, Title: id, RepoURL: "https://example.com/r", State: thread.State{OwnerID: "alice", Status: thread.AwaitingInput}})
		if i < 5 {
			diff(id, "a.ts")
		}
	}
	w := list{user: "bob", team: true}
	c := follow(t, s, w)
	shows := func(id string, n int32, names ...string) {
		t.Helper()
		eventually(t, func() string {
			if bad := c.differs(t, s, w); bad != "" {
				return bad
			}
			c.mu.Lock()
			defer c.mu.Unlock()
			got := c.threads[id]
			var want []*bandav1.Overlap
			for _, name := range names {
				want = append(want, &bandav1.Overlap{Title: name})
			}
			if got.OverlapCount != n || !equal(got.Overlaps, want) {
				return fmt.Sprintf("%s overlaps with %d: %v", id, got.OverlapCount, got.Overlaps)
			}
			return ""
		})
	}
	ctx := WithUser(t.Context(), "alice")
	shows("t0", 4, "t4", "t3", "t2")
	shows("t5", 0)
	diff("t5", "a.ts")
	shows("t0", 5, "t5", "t4", "t3")
	if _, err := s.UpdateThread(ctx, &bandav1.UpdateThreadRequest{ThreadId: "t5", Title: new("new")}); err != nil {
		t.Fatal(err)
	}
	shows("t0", 5, "new", "t4", "t3")
	if _, err := s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: "t5", Settled: new(true)}); err != nil {
		t.Fatal(err)
	}
	shows("t0", 4, "t4", "t3", "t2")
}

// A teammate's new thread reaches an idle team board at once (no delay), and
// server streams disable reverse-proxy buffering (X-Accel-Buffering: no).
func TestTeamListImmediateAndUnbuffered(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive = time.Hour
	s.TeamDelay = 5 * time.Second
	bob := follow(t, s, list{user: "bob", team: true})
	start := time.Now()
	put(t, s, store.Thread{ID: "fresh", Title: "Brand new", State: thread.State{OwnerID: "alice", Status: thread.Starting}})
	s.changed(get(t, s, "fresh"), nil)
	eventually(t, func() string {
		bob.mu.Lock()
		defer bob.mu.Unlock()
		if bob.threads["fresh"] == nil {
			return "fresh thread not received yet"
		}
		return ""
	})
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Errorf("new thread took %v to reach idle team board (TeamDelay=%v)", elapsed, s.TeamDelay)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	ctx, call := connect.NewClientContext(ctx)
	c := client(t, s, "bob")
	stream, err := c.WatchThreads(ctx, &bandav1.WatchThreadsRequest{Team: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := stream.Receive(); err != nil {
		t.Fatal(err)
	}
	if got := call.ResponseHeader().Get("X-Accel-Buffering"); got != "no" {
		t.Errorf("X-Accel-Buffering = %q, want %q", got, "no")
	}
}
