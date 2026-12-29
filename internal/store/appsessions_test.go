package store

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestAppSessions(t *testing.T) {
	db, ctx := testDB(t), context.Background()
	if err := migrate(ctx, db, embedded(t)); err != nil {
		t.Fatal(err)
	}
	s := &Store{db}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, u := range []string{"alice", "bob"} {
		must(s.SetUser(ctx, u, nil))
	}
	in := func(d time.Duration) time.Time { return time.Now().Add(d) }
	must(s.CreateAppSession(ctx, AppSession{ID: "a1", UserID: "alice", TokenHash: "h1", Device: "iPhone", ExpiresAt: in(time.Hour)}))
	must(s.CreateAppSession(ctx, AppSession{ID: "a2", UserID: "alice", TokenHash: "h2", Device: "iPad", ExpiresAt: in(-time.Second)}))
	must(s.CreateAppSession(ctx, AppSession{ID: "b1", UserID: "bob", TokenHash: "h3", Device: "iPhone", ExpiresAt: in(time.Hour)}))
	for endpoint, p := range map[string]PushSubscription{"of-a1": {UserID: "alice", AppSession: "a1"}, "of-a2": {UserID: "alice", AppSession: "a2"},
		"browser": {UserID: "alice", P256dh: []byte{1}, Auth: []byte{2}}} {
		p.Endpoint, p.Kinds = endpoint, []string{"asks"}
		must(s.PutPushSubscription(ctx, p))
	}
	endpoints := func() string {
		t.Helper()
		subs, err := s.PushSubscriptions(ctx, "alice")
		must(err)
		m := map[string]bool{}
		for _, p := range subs {
			m[p.Endpoint] = true
		}
		out := ""
		for _, e := range []string{"browser", "of-a1", "of-a2"} {
			if m[e] {
				out += e + " "
			}
		}
		return out
	}

	if a, err := s.AppSession(ctx, "h1"); err != nil || a.UserID != "alice" || a.Device != "iPhone" {
		t.Fatalf("got %+v, %v", a, err)
	}
	for _, h := range []string{"h2", "", "nope"} { // h2 expired
		if _, err := s.AppSession(ctx, h); !errors.Is(err, ErrNoAppSession) {
			t.Errorf("%q: %v", h, err)
		}
	}
	if list, err := s.AppSessions(ctx, "alice"); err != nil || len(list) != 1 || list[0].ID != "a1" {
		t.Errorf("alice's sessions: %+v, %v", list, err)
	}
	// An expired session gets no pushes, even before it is pruned.
	if got := endpoints(); got != "browser of-a1 " {
		t.Errorf("subscriptions %q", got)
	}
	must(s.PruneAppSessions(ctx))
	var n int
	must(db.QueryRow(ctx, `SELECT count(*) FROM app_sessions`).Scan(&n))
	if n != 2 {
		t.Errorf("%d sessions after pruning, want 2", n)
	}

	if _, err := s.DeleteAppSession(ctx, "a1", "bob"); !errors.Is(err, ErrNoAppSession) {
		t.Errorf("bob deleted alice's: %v", err)
	}
	if hash, err := s.DeleteAppSession(ctx, "a1", "alice"); err != nil || hash != "h1" {
		t.Errorf("delete: %q, %v", hash, err)
	}
	if _, err := s.AppSession(ctx, "h1"); !errors.Is(err, ErrNoAppSession) {
		t.Errorf("deleted session: %v", err)
	}
	if got := endpoints(); got != "browser " {
		t.Errorf("subscriptions after the sign-out %q", got)
	}
	// A phone has one token: its new one takes the old one's place, and only that one's.
	for _, e := range []string{"old", "new"} {
		must(s.PutPushSubscription(ctx, PushSubscription{Endpoint: e, UserID: "bob", Kinds: []string{"asks"}, AppSession: "b1"}))
	}
	if subs, err := s.PushSubscriptions(ctx, "bob"); err != nil || len(subs) != 1 || subs[0].Endpoint != "new" {
		t.Errorf("bob's subscriptions: %+v, %v", subs, err)
	}
	if got := endpoints(); got != "browser " {
		t.Errorf("alice's subscriptions %q", got)
	}
	// The phone's token moves to whoever signs in on it next, and a browser's has no session.
	must(s.PutPushSubscription(ctx, PushSubscription{Endpoint: "browser", UserID: "bob", Kinds: []string{"asks"}, AppSession: "b1"}))
	if subs, err := s.PushSubscriptions(ctx, "bob"); err != nil || len(subs) != 1 || subs[0].AppSession != "b1" {
		t.Errorf("bob's subscriptions: %+v, %v", subs, err)
	}
}
