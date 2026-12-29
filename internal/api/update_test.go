package api

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

func wantCode(t *testing.T, what string, err error, want connect.Code) {
	t.Helper()
	if got := connect.CodeOf(publicError(t.Context(), what, err)); err == nil || got != want {
		t.Errorf("%s: %v, want %v", what, err, want)
	}
}

// kinds are the thread's events as actor and kind.
func kinds(t *testing.T, s *Service, id string) []string {
	t.Helper()
	events, err := s.store.Events(t.Context(), id, 0)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, e := range events {
		m := e.ProtoReflect()
		out = append(out, e.Actor+" "+string(m.WhichOneof(m.Descriptor().Oneofs().ByName("kind")).Name()))
	}
	return out
}

func TestUpdateThread(t *testing.T) {
	s := testService(t, nil)
	put(t, s, store.Thread{ID: "t", Title: "Old", Model: "m", Effort: "high", Profile: "engineer", PermissionMode: "bypass", State: thread.State{Status: thread.Suspended}})
	alice, bob := WithUser(t.Context(), "alice"), WithUser(t.Context(), "bob")
	ask, chat := bandav1.PermissionMode_PERMISSION_MODE_ASK.Enum(), bandav1.Mode_MODE_CHAT.Enum()
	for what, req := range map[string]*bandav1.UpdateThreadRequest{
		"title": {Title: proto.String("New")}, "mode": {Mode: chat}, "model": {Model: proto.String("x")}, "effort": {Effort: proto.String("x")},
		"profile": {Profile: proto.String("spec")}, "permission mode": {PermissionMode: ask}, "trusted": {Trusted: proto.Bool(false)}, "team identity": {TeamIdentity: proto.Bool(false)},
	} {
		req.ThreadId = "t"
		_, err := s.UpdateThread(bob, req)
		wantCode(t, "a teammate's "+what, err, connect.CodePermissionDenied)
	}
	// All of it or nothing: a subscription has no trust, so the title stays too.
	_, err := s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", Title: proto.String("New"), Mode: chat, PermissionMode: ask, Trusted: proto.Bool(true)})
	wantCode(t, "trust on a subscription", err, connect.CodeFailedPrecondition)
	for what, req := range map[string]*bandav1.UpdateThreadRequest{
		"empty title": {Title: proto.String(" ")}, "no mode": {Mode: bandav1.Mode_MODE_UNSPECIFIED.Enum()}, "unknown profile": {Profile: proto.String("x")},
		"no permission mode": {PermissionMode: bandav1.PermissionMode_PERMISSION_MODE_UNSPECIFIED.Enum()},
	} {
		req.ThreadId = "t"
		_, err := s.UpdateThread(alice, req)
		wantCode(t, what, err, connect.CodeInvalidArgument)
	}
	_, err = s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", TeamIdentity: proto.Bool(true)})
	wantCode(t, "no team identity set up", err, connect.CodeFailedPrecondition)
	if got := kinds(t, s, "t"); got != nil || get(t, s, "t").Title != "Old" {
		t.Fatalf("a refused change left %v", got)
	}

	all := &bandav1.UpdateThreadRequest{ThreadId: "t", Title: proto.String("New"), Mode: chat, Effort: proto.String("low"), Model: proto.String(""), PermissionMode: ask}
	for range 2 { // the second changes nothing
		if _, err := s.UpdateThread(alice, all); err != nil {
			t.Fatal(err)
		}
	}
	got := get(t, s, "t")
	if got.Title != "New" || got.Mode != thread.ChatMode || got.Model != "m" || got.Effort != "low" || got.Profile != "engineer" || got.PermissionMode != "ask" {
		t.Errorf("got %+v", got)
	}
	if got, want := kinds(t, s, "t"), []string{"alice thread_renamed", "alice mode_changed", "alice agent_settings", "alice permission_mode_changed"}; !slices.Equal(got, want) {
		t.Errorf("events %v, want %v", got, want)
	}

	// On the team's identity teammates can be trusted; leaving it ends that.
	s.TeamIdentity = true
	if _, err := s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", TeamIdentity: proto.Bool(true), Trusted: proto.Bool(true)}); err != nil {
		t.Fatal(err)
	}
	if got := get(t, s, "t"); !got.TeamIdentity || !got.Trusted {
		t.Errorf("on the team: identity %v, trusted %v", got.TeamIdentity, got.Trusted)
	}
	if _, err := s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", TeamIdentity: proto.Bool(false)}); err != nil {
		t.Fatal(err)
	}
	if got := get(t, s, "t"); got.TeamIdentity || got.Trusted {
		t.Errorf("off the team: identity %v, trusted %v", got.TeamIdentity, got.Trusted)
	}
}

// A view is the caller's own: a teammate's leaves the owner's and the environment alone.
func TestSetView(t *testing.T) {
	s := testService(t, nil)
	put(t, s, store.Thread{ID: "t", State: thread.State{Status: thread.AwaitingInput}})
	set := func(by string, req *bandav1.SetViewRequest) store.Thread {
		t.Helper()
		req.ThreadId = "t"
		if _, err := s.SetView(WithUser(t.Context(), by), req); err != nil {
			t.Fatal(err)
		}
		got, err := s.store.GetFor(t.Context(), "t", by)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	later := timestamppb.New(time.Now().Add(time.Hour))
	if got := set("bob", &bandav1.SetViewRequest{SnoozedUntil: later, Settled: proto.Bool(true)}); got.SnoozedUntil == nil || !got.Settled || got.Status != thread.AwaitingInput {
		t.Errorf("bob's: snoozed until %v, settled %v, %s", got.SnoozedUntil, got.Settled, got.Status)
	}
	if got := set("bob", &bandav1.SetViewRequest{Read: true}); got.SnoozedUntil == nil || !got.Settled {
		t.Error("reading it changed the rest of bob's view")
	}
	if got := set("alice", &bandav1.SetViewRequest{SnoozedUntil: &timestamppb.Timestamp{}}); got.SnoozedUntil != nil || got.Settled || got.Status != thread.AwaitingInput {
		t.Errorf("alice's: snoozed until %v, settled %v, %s", got.SnoozedUntil, got.Settled, got.Status)
	}
	if got := set("alice", &bandav1.SetViewRequest{SnoozedUntil: later}); got.SnoozedUntil == nil || got.Status != thread.Suspended {
		t.Errorf("alice's: snoozed until %v, %s", got.SnoozedUntil, got.Status)
	}
	if got := set("alice", &bandav1.SetViewRequest{SnoozedUntil: &timestamppb.Timestamp{}}); got.SnoozedUntil != nil {
		t.Errorf("the snooze didn't end: %v", got.SnoozedUntil)
	}

	_, err := s.Wake(WithUser(t.Context(), "bob"), &bandav1.ThreadRef{ThreadId: "t"})
	wantCode(t, "a teammate's wake", err, connect.CodePermissionDenied)
	if _, err := s.Wake(WithUser(t.Context(), "alice"), &bandav1.ThreadRef{ThreadId: "t"}); err != nil || get(t, s, "t").Status != thread.Starting {
		t.Errorf("the owner's wake: %v, %s", err, get(t, s, "t").Status)
	}
}

func TestHandoffAnswer(t *testing.T) {
	s := testService(t, nil)
	for _, id := range []string{"a", "b", "c"} {
		put(t, s, store.Thread{ID: id, State: thread.State{Status: thread.Suspended}})
		if _, _, err := s.store.Update(t.Context(), id, func(_ *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
			t.HandoffTo = "bob"
			return nil, nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	answer := func(by, id string, accept bool) error {
		_, err := s.HandoffAnswer(WithUser(t.Context(), by), &bandav1.HandoffAnswerRequest{ThreadId: id, Accept: accept})
		return err
	}
	wantCode(t, "a bystander accepts", answer("carol", "a", true), connect.CodePermissionDenied)
	wantCode(t, "a bystander declines", answer("carol", "a", false), connect.CodePermissionDenied)
	wantCode(t, "the owner accepts", answer("alice", "a", true), connect.CodePermissionDenied)
	for _, x := range []struct {
		by, id string
		accept bool
		owner  string
	}{{"bob", "a", true, "bob"}, {"bob", "b", false, "alice"}, {"alice", "c", false, "alice"}} {
		if err := answer(x.by, x.id, x.accept); err != nil {
			t.Fatal(err)
		}
		if got := get(t, s, x.id); got.OwnerID != x.owner || got.HandoffTo != "" {
			t.Errorf("%s answers %v: owner %s, offered to %q", x.by, x.accept, got.OwnerID, got.HandoffTo)
		}
	}
}

func TestUpdateMe(t *testing.T) {
	s := testService(t, nil)
	ctx := WithUser(t.Context(), "alice")
	if err := s.store.EnsureUser(ctx, "alice"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateMe(ctx, &bandav1.UpdateMeRequest{GitIdentity: &bandav1.GitIdentity{Name: "Al", Email: "al@example.com"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateMe(ctx, &bandav1.UpdateMeRequest{ThreadDefaults: &bandav1.ThreadDefaults{Profile: "spec"}}); err != nil {
		t.Fatal(err)
	}
	// One default at a time: the others stay.
	if _, err := s.UpdateMe(ctx, &bandav1.UpdateMeRequest{ThreadDefaults: &bandav1.ThreadDefaults{Model: "m", PermissionMode: bandav1.PermissionMode_PERMISSION_MODE_PLAN}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateMe(ctx, &bandav1.UpdateMeRequest{ThreadDefaults: &bandav1.ThreadDefaults{Effort: "low"}}); err != nil {
		t.Fatal(err)
	}
	_, err := s.UpdateMe(ctx, &bandav1.UpdateMeRequest{ThreadDefaults: &bandav1.ThreadDefaults{Profile: "devops"}, GitIdentity: &bandav1.GitIdentity{Email: "no-at-sign"}})
	wantCode(t, "one part refused", err, connect.CodeInvalidArgument)
	got, err := s.GetSettings(ctx, &emptypb.Empty{})
	if err != nil {
		t.Fatal(err)
	}
	if d := got.ThreadDefaults; got.GitIdentity.Name != "Al" || d.Profile != "spec" || d.Model != "m" || d.Effort != "low" || d.PermissionMode != bandav1.PermissionMode_PERMISSION_MODE_PLAN {
		t.Errorf("got %v, %v", got.GitIdentity, got.ThreadDefaults)
	}
}

func TestListThreads(t *testing.T) {
	s := testService(t, nil)
	idleOf := func(owner string) thread.State { return thread.State{Status: thread.Suspended, OwnerID: owner} }
	put(t, s, store.Thread{ID: "mine", Title: "Source", State: idleOf("alice")})
	put(t, s, store.Thread{ID: "child", ParentID: "mine", State: idleOf("bob")})
	put(t, s, store.Thread{ID: "fork", ForkedFrom: "mine", RaceID: "r", State: idleOf("bob")})
	for want, req := range map[string]*bandav1.ListThreadsRequest{
		"mine": {}, "child fork": {OwnerId: "bob"}, "child": {ParentId: "mine"}, "fork": {Races: true}, "child fork mine": {Recent: true},
	} {
		res, err := s.ListThreads(WithUser(t.Context(), "alice"), req)
		if err != nil {
			t.Fatal(err)
		}
		var ids []string
		for _, th := range res.Threads {
			ids = append(ids, th.Id)
			if th.Id == "fork" && th.ForkedFrom.GetTitle() != "Source" {
				t.Errorf("the fork's source is called %q", th.ForkedFrom.GetTitle())
			}
		}
		slices.Sort(ids)
		if got := strings.Join(ids, " "); got != want {
			t.Errorf("%v lists %q, want %q", req, got, want)
		}
	}
}

// A message with nothing set is a keepalive, so a list that is empty has to
// say something, or clients never hear of it.
func TestEmptyListsAreNoKeepalives(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive = 100 * time.Millisecond
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	c := client(t, s, "alice")
	inbox, err := c.InboxWatch(ctx, &emptypb.Empty{})
	if err != nil {
		t.Fatal(err)
	}
	board, err := c.TeamWatch(ctx, &emptypb.Empty{})
	if err != nil {
		t.Fatal(err)
	}
	put(t, s, store.Thread{ID: "t", State: thread.State{Status: thread.Suspended}})
	ports, err := c.PreviewWatch(ctx, &bandav1.ThreadRef{ThreadId: "t"})
	if err != nil {
		t.Fatal(err)
	}
	for i := range 2 { // the state, then a keepalive
		in, err1 := inbox.Receive()
		team, err2 := board.Receive()
		port, err3 := ports.Receive()
		if err1 != nil || err2 != nil || err3 != nil {
			t.Fatal(err1, err2, err3)
		}
		for what, m := range map[string]proto.Message{"inbox": in, "board": team, "ports": port} {
			if empty := proto.Size(m) == 0; empty != (i == 1) {
				t.Errorf("message %d of the %s: %v", i, what, m)
			}
		}
	}
}
