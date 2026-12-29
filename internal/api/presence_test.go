package api

import (
	"slices"
	"testing"
)

func TestPresence(t *testing.T) {
	s := New(nil, nil)
	got := func(w *threadWatcher) []string {
		t.Helper()
		e := <-w.events
		return e.GetPresenceChanged().GetUserIds()
	}
	alice := s.watch("t", "alice")
	if u := got(alice); !slices.Equal(u, []string{"alice"}) {
		t.Fatalf("alice joins: %v", u)
	}
	bob1 := s.watch("t", "bob")
	bob2 := s.watch("t", "bob") // a second tab
	for _, want := range [][]string{{"alice", "bob"}, {"alice", "bob"}} {
		if u := got(alice); !slices.Equal(u, want) {
			t.Fatalf("bob joins: %v", u)
		}
	}
	if u := got(bob2); !slices.Equal(u, []string{"alice", "bob"}) {
		t.Fatalf("a new watcher gets the presence: %v", u)
	}
	s.unwatch("t", bob1)
	select {
	case e := <-alice.events:
		t.Fatalf("bob is still here in another tab, got %v", e)
	default:
	}
	s.unwatch("t", bob2)
	if u := got(alice); !slices.Equal(u, []string{"alice"}) {
		t.Fatalf("bob leaves: %v", u)
	}
	s.unwatch("t", alice)
	if u := s.present("t"); len(u) != 0 {
		t.Fatalf("presence left behind: %v", u)
	}
}
