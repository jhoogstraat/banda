package store

import (
	"context"
	"errors"
	"io/fs"
	"reflect"
	"testing"
	"testing/fstest"
	"time"

	"google.golang.org/protobuf/proto"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store/storetest"
	"github.com/jhoogstraat/banda/internal/thread"
)

func open(t *testing.T) *Store {
	t.Helper()
	t.Parallel()
	s, err := Open(context.Background(), storetest.URL(t))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func said(text string) *bandav1.Event {
	return &bandav1.Event{Actor: "agent", Kind: &bandav1.Event_AgentText{AgentText: &bandav1.AgentText{Text: text}}}
}

// A database holds what earlier versions stored: fields, kinds and enum values
// dropped since are left out, the rest is read.
func TestEventsOfEarlierVersions(t *testing.T) {
	s, ctx := open(t), t.Context()
	if err := s.Create(ctx, Thread{ID: "t", State: thread.State{OwnerID: "alice", Status: thread.Suspended, Mode: thread.AgentMode},
		Activity: &bandav1.TeamActivity{Text: "a"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(ctx, `UPDATE threads SET activity = activity || '{"dropped": 1}';
		INSERT INTO events (thread_id, seq, body) VALUES
		('t', 1, '{"seq": "1", "actor": "bob", "dropped": [1], "message": {"text": "hi", "dropped": {"a": 1}}}'),
		('t', 2, '{"seq": "2", "actor": "system", "droppedKind": {"text": "x"}}'),
		('t', 3, '{"seq": "3", "actor": "system", "statusChanged": {"status": "STATUS_DROPPED", "reason": "r"}}')`); err != nil {
		t.Fatal(err)
	}
	events, err := s.Events(ctx, "t", 0)
	if err != nil || len(events) != 3 || events[0].GetMessage().GetText() != "hi" || events[1].Seq != 2 || events[2].GetStatusChanged().GetReason() != "r" {
		t.Errorf("read %v, %v", events, err)
	}
	if got, err := s.Get(ctx, "t"); err != nil || got.Activity.GetText() != "a" {
		t.Errorf("the activity is %v, %v", got.Activity, err)
	}
}

// The palette asks for everyone's threads by title: none may be missing.
func TestRecent(t *testing.T) {
	s, ctx := open(t), t.Context()
	if err := s.Create(ctx, Thread{ID: "new", State: thread.State{OwnerID: "alice", Status: thread.Suspended, Mode: thread.AgentMode}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(ctx, `CREATE TEMP TABLE copies AS SELECT * FROM threads; INSERT INTO threads
		SELECT (jsonb_populate_record(c, jsonb_build_object('id', 'old' || n, 'owner_id', 'bob', 'updated_at', now() - interval '1 year'))).* FROM copies c, generate_series(1, 600) n`); err != nil {
		t.Fatal(err)
	}
	for n, want := range map[int]int{0: 601, 30: 30} {
		if got, err := s.Recent(ctx, "", "alice", n); err != nil || len(got) != want || got[0].ID != "new" {
			t.Errorf("Recent(%d) lists %d, want %d (%v)", n, len(got), want, err)
		}
	}
}

// Every column a Thread holds comes back as it was written.
func TestThreadRoundTrip(t *testing.T) {
	s, ctx := open(t), t.Context()
	at := time.Now().Truncate(time.Microsecond)
	want := Thread{State: thread.State{OwnerID: "alice", Status: thread.Working, Mode: thread.AgentMode, Turns: 2, Requests: 1, Trusted: true, EnvAPIKey: true, HandoffTo: "bob"},
		ID: "t", Title: "T", RepoURL: "r", BaseBranch: "main", Branch: "b", Model: "m", Effort: "e", Profile: "spec", PendingPrompt: "p", TeamIdentity: true,
		PendingImages: []string{"i"}, PendingTeammate: true, RunnerHash: "h", Additions: 1, Deletions: 2, DeliveredSeq: 3, AutoPush: "x", EnvDeleteAt: &at, EnvDeleted: true, EnvPushed: true, SessionMoved: true,
		PermissionMode: "ask", Permissions: map[string]string{"1": "Bash"}, AllowedTools: []string{"Edit"}, ForkTurn: 4, RaceID: "race", ParentID: "parent",
		WakeParent: true, WokeParent: &at, Handoffs: 5, EnvStartedAt: at, Activity: &bandav1.TeamActivity{Text: "a"}}
	for _, f := range reflect.VisibleFields(reflect.TypeFor[Thread]()) { // a new field must be covered here
		if f.Tag.Get("store") == "" && f.Name != "APIKey" && f.Name != "ForkedFrom" && reflect.ValueOf(want).FieldByIndex(f.Index).IsZero() {
			t.Fatalf("%s is not set", f.Name)
		}
	}
	if err := s.Create(ctx, want); err != nil {
		t.Fatal(err)
	}
	check := func(got Thread) {
		t.Helper()
		if !proto.Equal(got.Activity, want.Activity) || !got.EnvDeleteAt.Equal(at) || !got.WokeParent.Equal(at) || !got.EnvStartedAt.Equal(at) {
			t.Errorf("got %v at %v, %v and %v", got.Activity, got.EnvDeleteAt, got.WokeParent, got.EnvStartedAt)
		}
		if !got.APIKey {
			t.Error("the team's identity counts as a key")
		}
		got.Activity, got.EnvDeleteAt, got.WokeParent, got.EnvStartedAt = want.Activity, want.EnvDeleteAt, want.WokeParent, want.EnvStartedAt
		got.APIKey, got.CreatedAt, got.UpdatedAt = false, time.Time{}, time.Time{}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("got  %+v\nwant %+v", got, want)
		}
	}
	got, err := s.Get(ctx, "t")
	if err != nil {
		t.Fatal(err)
	}
	check(got)
	listed, err := s.List(ctx, "alice", "carol")
	if err != nil || len(listed) != 1 {
		t.Fatalf("%d listed, %v", len(listed), err)
	}
	check(listed[0])

	if err := s.Create(ctx, Thread{ID: "bare", State: thread.State{OwnerID: "bob", Status: thread.Starting, Mode: thread.AgentMode}, ForkedFrom: "t"}); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Get(ctx, "bare"); err != nil || got.PermissionMode != "bypass" || got.Permissions == nil || got.Additions != 1 {
		t.Errorf("a thread that sets little: %+v, %v", got, err)
	}
	if _, err := s.Get(ctx, "none"); !errors.Is(err, ErrNotFound) {
		t.Errorf("no such thread: %v", err)
	}
}

func TestUpdate(t *testing.T) {
	s, ctx := open(t), t.Context()
	if err := s.Create(ctx, Thread{ID: "t", State: thread.State{OwnerID: "alice", Status: thread.Starting, Mode: thread.AgentMode}}); err != nil {
		t.Fatal(err)
	}
	created, _ := s.Get(ctx, "t")

	// Changes in place, and a diff.
	diff := "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n-a\n+b\n+c\n"
	got, events, err := s.Update(ctx, "t", func(tx *Store, t *Thread) ([]*bandav1.Event, error) {
		t.Permissions["1"], t.Status = "Bash", thread.Working
		if changed, err := tx.SetDiff(ctx, t, diff); err != nil || !changed {
			return nil, errors.Join(err, errors.New("the diff is new"))
		}
		t.AutoPush = "pushed"
		return nil, nil
	})
	if err != nil || len(events) != 0 {
		t.Fatal(events, err)
	}
	stored, _ := s.Get(ctx, "t")
	if stored.Permissions["1"] != "Bash" || stored.Status != thread.Working || stored.AutoPush != "pushed" || stored.Additions != 2 || stored.Deletions != 1 {
		t.Errorf("stored %+v", stored)
	}
	if !got.UpdatedAt.Equal(created.UpdatedAt) {
		t.Error("without an event the thread wasn't active")
	}
	if got, err := s.Diff(ctx, "t"); err != nil || got != diff {
		t.Errorf("diff %q, %v", got, err)
	}

	got, events, err = s.Update(ctx, "t", func(tx *Store, t *Thread) ([]*bandav1.Event, error) {
		if changed, err := tx.SetDiff(ctx, t, diff); err != nil || changed {
			return nil, errors.Join(err, errors.New("the diff is the same"))
		}
		return []*bandav1.Event{said("one"), said("two\x00")}, nil
	})
	if err != nil || len(events) != 2 || events[1].Seq != 2 || got.LastSeq != 2 || !got.UpdatedAt.After(created.UpdatedAt) {
		t.Fatalf("%v, last seq %d, %v", events, got.LastSeq, err)
	}
	if w, err := s.Works(ctx, []string{"t"}); err != nil || w["t"].Reply != "two\ufffd" || w["t"].Diff != diff || w["t"].Turns != 0 {
		t.Errorf("works %+v, %v", w, err)
	}
	back, err := s.Events(ctx, "t", 0)
	if err != nil || len(back) != 2 || back[0].Seq != 1 || back[1].GetAgentText().GetText() != "two\ufffd" || back[1].ThreadId != "t" {
		t.Errorf("stored events %v, %v", back, err)
	}
	if after, _ := s.Get(ctx, "t"); after.Activity.GetText() == "" || after.LastSeq != 2 {
		t.Errorf("stored %+v", after)
	}

	broken := errors.New("broken")
	if _, events, err := s.Update(ctx, "t", func(tx *Store, t *Thread) ([]*bandav1.Event, error) {
		t.Title = "lost"
		return []*bandav1.Event{said("lost")}, broken
	}); err != broken || events != nil {
		t.Errorf("got %v, %v", events, err)
	}
	if after, _ := s.Get(ctx, "t"); after.Title != "" || after.LastSeq != 2 {
		t.Errorf("an error saved %+v", after)
	}
}

// Diffs from before 0015 get their counts.
func TestMigrateDiffStats(t *testing.T) {
	db, ctx := testDB(t), context.Background()
	old := fstest.MapFS{}
	names, _ := fs.Glob(embedded(t), "*.sql")
	for _, n := range names {
		if n < "0015" {
			b, _ := fs.ReadFile(embedded(t), n)
			old[n] = &fstest.MapFile{Data: b}
		}
	}
	if err := migrate(ctx, db, old); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO threads (id, owner_id, title, repo_url, base_branch, branch, model, effort, status, mode, diff)
		VALUES ('a', 'alice', '', '', '', '', '', '', 'suspended', 'agent', $1), ('b', 'alice', '', '', '', '', '', '', 'suspended', 'agent', '')`,
		"diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n-a\n+b\n+c\n+\n d\n"); err != nil {
		t.Fatal(err)
	}
	if err := migrate(ctx, db, embedded(t)); err != nil {
		t.Fatal(err)
	}
	s := &Store{db}
	if a, err := s.Get(ctx, "a"); err != nil || a.Additions != 3 || a.Deletions != 1 {
		t.Errorf("+%d -%d, %v", a.Additions, a.Deletions, err)
	}
	if b, err := s.Get(ctx, "b"); err != nil || b.Additions != 0 || b.Deletions != 0 {
		t.Errorf("+%d -%d, %v", b.Additions, b.Deletions, err)
	}
}
