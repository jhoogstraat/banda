package api

import (
	"math"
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
	_, err := s.UpdateThread(bob, &bandav1.UpdateThreadRequest{ThreadId: "t", Title: proto.String("New")})
	wantCode(t, "a teammate", err, connect.CodePermissionDenied)
	// All of it or nothing: a subscription has no trust, so the title stays too.
	_, err = s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", Title: proto.String("New"), Mode: chat, PermissionMode: ask, Trusted: proto.Bool(true)})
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

	_, err := s.SetView(WithUser(t.Context(), "alice"), &bandav1.SetViewRequest{ThreadId: "none", Settled: proto.Bool(true)})
	wantCode(t, "no such thread", err, connect.CodeNotFound)
}

func TestUpdateMe(t *testing.T) {
	s := testService(t, nil)
	ctx := WithUser(t.Context(), "alice")
	if err := s.store.SetUser(ctx, "alice", nil); err != nil {
		t.Fatal(err)
	}
	for _, req := range []*bandav1.UpdateMeRequest{ // what a request leaves out stays
		{GitIdentity: &bandav1.GitIdentity{Name: "Al", Email: "al@example.com"}},
		{ThreadDefaults: &bandav1.ThreadDefaults{Profile: "spec"}},
		{ThreadDefaults: &bandav1.ThreadDefaults{Model: "m", PermissionMode: bandav1.PermissionMode_PERMISSION_MODE_PLAN}},
		{ThreadDefaults: &bandav1.ThreadDefaults{Effort: "low"}},
	} {
		if _, err := s.UpdateMe(ctx, req); err != nil {
			t.Fatal(err)
		}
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

// The message that first runs on another model or effort says what changed, and
// only that one: not one that joins a turn on the old ones, nor one between
// people, nor any when the owner switched back before it.
func TestModelSwitch(t *testing.T) {
	s := testService(t, nil)
	alice := WithUser(t.Context(), "alice")
	r := running(t, s, store.Thread{ID: "t", Model: "opus", Effort: "medium", RanModel: "opus", RanEffort: "medium",
		State: thread.State{Status: thread.AwaitingInput, Mode: thread.AgentMode}})
	s.received(alice, "t", r, ready(false))
	set := func(model, effort string) {
		t.Helper()
		if _, err := s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", Model: &model, Effort: &effort}); err != nil {
			t.Fatal(err)
		}
	}
	last := func(id, kind string) *bandav1.Event {
		t.Helper()
		events, err := s.store.LatestOf(alice, id, math.MaxInt64, 1, kind)
		if err != nil || len(events) != 1 {
			t.Fatalf("%d %s events, %v", len(events), kind, err)
		}
		return events[0]
	}
	is := func(what string, got, want *bandav1.ModelSwitch) {
		t.Helper()
		if !proto.Equal(got, want) {
			t.Errorf("%s: got %v, want %v", what, got, want)
		}
	}
	forged := &bandav1.ModelSwitch{FromModel: "x", ToModel: "y"}
	post := func(what string, m *bandav1.Message, want *bandav1.ModelSwitch) {
		t.Helper()
		m.Text, m.ModelSwitch = what, forged
		if _, err := s.SendMessage(alice, &bandav1.SendMessageRequest{ThreadId: "t", Message: m}); err != nil {
			t.Fatal(err)
		}
		is(what, last("t", "message").GetMessage().ModelSwitch, want)
	}
	end := func() { s.received(alice, "t", r, says(&bandav1.TurnEnded{})) }

	set("", "xhigh")
	set("", "medium")
	post("switched back", &bandav1.Message{}, nil)
	set("", "xhigh")
	post("joins the running turn", &bandav1.Message{}, nil)
	end()
	end()
	post("to a person", &bandav1.Message{MentionedUserIds: []string{"bob"}}, nil)
	post("the first on it", &bandav1.Message{MentionsAgent: true}, &bandav1.ModelSwitch{FromModel: "opus", FromEffort: "medium", ToModel: "opus", ToEffort: "xhigh"})
	end()
	post("the second", &bandav1.Message{MentionsAgent: true}, nil)
	end()

	// A fork goes on from what its source ran on.
	forks, err := s.Fork(alice, &bandav1.ForkRequest{ThreadId: "t", Prompt: "go on", Tries: []*bandav1.RaceTry{{Model: "sonnet"}, {}}})
	if err != nil {
		t.Fatal(err)
	}
	is("a fork on another model", last(forks.Threads[0].Id, "message").GetMessage().ModelSwitch,
		&bandav1.ModelSwitch{FromModel: "opus", FromEffort: "xhigh", ToModel: "sonnet", ToEffort: "xhigh"})
	is("a fork on the same", last(forks.Threads[1].Id, "message").GetMessage().ModelSwitch, nil)
	fresh, err := s.CreateThreads(alice, &bandav1.CreateThreadsRequest{Prompt: "hi", Tries: []*bandav1.RaceTry{{Model: "sonnet"}}})
	if err != nil {
		t.Fatal(err)
	}
	is("a new thread", last(fresh.Threads[0].Id, "message").GetMessage().ModelSwitch, nil)
}

// The environment starts with the settings of that moment: what the waiting
// prompt ran on is what the next message is measured from.
func TestModelSwitchWhileStarting(t *testing.T) {
	s := testService(t, nil)
	alice := WithUser(t.Context(), "alice")
	r := running(t, s, store.Thread{ID: "t", Model: "opus", Effort: "high", RanModel: "opus", RanEffort: "high", PendingPrompt: "hi",
		State: thread.State{Status: thread.Starting}})
	if _, err := s.UpdateThread(alice, &bandav1.UpdateThreadRequest{ThreadId: "t", Model: proto.String("sonnet")}); err != nil {
		t.Fatal(err)
	}
	s.received(alice, "t", r, ready(true))
	s.received(alice, "t", r, says(&bandav1.TurnEnded{}))
	if _, err := s.SendMessage(alice, &bandav1.SendMessageRequest{ThreadId: "t", Message: &bandav1.Message{Text: "next"}}); err != nil {
		t.Fatal(err)
	}
	got, err := s.store.LatestOf(alice, "t", math.MaxInt64, 1, "message")
	if err != nil || len(got) != 1 {
		t.Fatalf("%d messages, %v", len(got), err)
	}
	if m := got[0].GetMessage(); m.ModelSwitch != nil {
		t.Errorf("nothing ran on opus, yet the next message says %v", m.ModelSwitch)
	}
}

// A teammate's request that the owner approves runs on the owner's settings: the answer says so.
func TestModelSwitchOfRequest(t *testing.T) {
	s := testService(t, nil)
	alice, bob := WithUser(t.Context(), "alice"), WithUser(t.Context(), "bob")
	r := running(t, s, store.Thread{ID: "t", Model: "opus", Effort: "low", RanModel: "opus", RanEffort: "high", TeamIdentity: true,
		State: thread.State{Status: thread.AwaitingInput, Mode: thread.AgentMode, EnvAPIKey: true}})
	s.received(alice, "t", r, ready(false))
	for i, want := range []*bandav1.ModelSwitch{nil, {FromModel: "opus", FromEffort: "high", ToModel: "opus", ToEffort: "low"}} {
		if _, err := s.SendMessage(bob, &bandav1.SendMessageRequest{ThreadId: "t", Message: &bandav1.Message{Text: "please", MentionsAgent: true}}); err != nil {
			t.Fatal(err)
		}
		asked, err := s.store.LatestOf(alice, "t", math.MaxInt64, 1, "turnRequest")
		if err != nil || len(asked) != 1 {
			t.Fatalf("%d requests, %v", len(asked), err)
		}
		if _, err := s.ResolveTurn(alice, &bandav1.ResolveTurnRequest{ThreadId: "t", RequestSeq: asked[0].Seq, Approve: i == 1}); err != nil {
			t.Fatal(err)
		}
		got, err := s.store.LatestOf(alice, "t", math.MaxInt64, 1, "turnRequestResolved")
		if err != nil || len(got) != 1 {
			t.Fatalf("%d answers, %v", len(got), err)
		}
		if s := got[0].GetTurnRequestResolved().ModelSwitch; !proto.Equal(s, want) {
			t.Errorf("approved %v: got %v, want %v", i == 1, s, want)
		}
	}
}
