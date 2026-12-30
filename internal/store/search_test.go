package store

import (
	"testing"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/thread"
)

func TestTsquery(t *testing.T) {
	for in, want := range map[string]string{
		"":                           "",
		"  !&|() ":                   "",
		"auth setup":                 "auth:* & setup:*",
		"hello1.txt, web/src/lib.":   "hello1.txt:* & web/src/lib:*",
		"don't 'quote' a:b !x <-> y": "don:* & t:* & quote:* & a:* & b:* & x:* & y:*",
		"Größe café":                 "Größe:* & café:*",
	} {
		if got := tsquery(in); got != want {
			t.Errorf("tsquery(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSearchSkipTeamOnly(t *testing.T) {
	s, ctx := open(t), t.Context()
	if err := s.Create(ctx, Thread{ID: "t", Title: "search", State: thread.State{OwnerID: "alice", Status: thread.AwaitingInput, Mode: thread.ChatMode}}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Update(ctx, "t", func(_ *Store, _ *Thread) ([]*bandav1.Event, error) {
		return []*bandav1.Event{
			{Actor: "alice", Kind: &bandav1.Event_Message{Message: &bandav1.Message{Text: "zebracorn prompt"}}},
			{Actor: "bob", Kind: &bandav1.Event_Message{Message: &bandav1.Message{Text: "zebracorn chat", TeamOnly: true}}},
			{Actor: "bob", Kind: &bandav1.Event_Message{Message: &bandav1.Message{Text: "@agent zebracorn proposal", Proposal: true}}},
		}, nil
	}); err != nil {
		t.Fatal(err)
	}
	allHits, err := s.Search(ctx, SearchQuery{Words: "zebracorn", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(allHits) != 3 {
		t.Fatalf("people search got %d hits, want 3", len(allHits))
	}
	agentHits, err := s.Search(ctx, SearchQuery{Words: "zebracorn", Limit: 10, SkipTeamOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(agentHits) != 1 || agentHits[0].Seq != 1 {
		t.Fatalf("agent search got %+v, want only seq 1", agentHits)
	}
}
