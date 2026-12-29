package api

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
	"time"

	"google.golang.org/protobuf/encoding/protojson"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// The cases alerts() in web/src/lib/inbox.ts runs too (inbox.check.ts).
func TestAlerts(t *testing.T) {
	raw, err := os.ReadFile("../../web/src/lib/alerts.cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name       string
		Prev, Next json.RawMessage
		Want       []pushMessage
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		var prev, next bandav1.WatchThreadsResponse
		if err := protojson.Unmarshal(c.Prev, &prev); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if err := protojson.Unmarshal(c.Next, &next); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		was := map[string]*bandav1.Thread{}
		for _, t := range prev.Threads {
			was[t.Id] = t
		}
		if got := alerts(was, prev.GetLoginNeeded(), &next, func(id string) string { return id }, time.Now()); !slices.Equal(got, c.Want) {
			t.Errorf("%s: got %+v", c.Name, got)
		}
	}
}
