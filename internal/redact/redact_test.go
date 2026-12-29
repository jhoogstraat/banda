package redact

import (
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

func TestMessage(t *testing.T) {
	clean := func(_ protoreflect.Name, s string) string { return strings.ReplaceAll(s, "secret", "[redacted]") }
	for _, m := range []*bandav1.ConnectRequest{
		{Kind: &bandav1.ConnectRequest_Event{Event: &bandav1.Event{Kind: &bandav1.Event_PlanChanged{PlanChanged: &bandav1.PlanChanged{
			Items: []*bandav1.PlanItem{{Content: "a"}, {Content: "a secret", Status: "secret"}}}}}}},
		{Kind: &bandav1.ConnectRequest_FileResponse{FileResponse: &bandav1.FileResponse{Paths: []string{"a", "secret.txt"}, Content: "secret"}}},
		{Kind: &bandav1.ConnectRequest_TerminalOutput{TerminalOutput: &bandav1.TerminalOutput{Data: []byte("\xff secret")}}},
	} {
		Message(m, clean)
		b, _ := proto.Marshal(m)
		if strings.Contains(string(b), "secret") || !strings.Contains(string(b), "[redacted]") {
			t.Errorf("not redacted: %v", m)
		}
	}
}

// However a text is cut, no viewer sees a secret or a part of one.
func TestStream(t *testing.T) {
	secrets := []string{"hunter2hunter2", "hunter2", "2abc", "ghs_"}
	clean := func(s string) string {
		s = strings.ReplaceAll(s, "ghs_0123456789", "[redacted]")
		for _, v := range secrets[:3] {
			s = strings.ReplaceAll(s, v, "[redacted]")
		}
		return s
	}
	const text = "pw=hunter2hunter2, héllo hunter2 and hunter2abc; token ghs_0123456789 hunt over"
	want := clean(text)
	for size := 1; size < len(text); size++ {
		var s Stream
		got := ""
		for i := 0; i < len(text); i += size {
			got += s.Next(text[i:min(i+size, len(text))], secrets, clean)
			if !strings.HasPrefix(want, got) {
				t.Fatalf("in pieces of %d: %q", size, got)
			}
		}
		if got != want[:len(want)-len(s.held)] || len(s.held) > len("hunter2") {
			t.Errorf("in pieces of %d: %q, holding %q", size, got, s.held)
		}
	}
	var s Stream
	if got := s.Next("Working on it", secrets, clean); got != "Working on it" {
		t.Errorf("ordinary text is held back: %q", got)
	}
}

func TestStreamEvent(t *testing.T) {
	delta := func(text string) *bandav1.Event {
		return &bandav1.Event{Kind: &bandav1.Event_AgentTextDelta{AgentTextDelta: &bandav1.AgentTextDelta{Text: text}}}
	}
	clean := func(s string) string { return strings.ReplaceAll(s, "hunter2", "[redacted]") }
	var s Stream
	for _, c := range []struct {
		e    *bandav1.Event
		want string
	}{
		{delta("pw hunt"), "pw "},
		{&bandav1.Event{Kind: &bandav1.Event_AutoPush{AutoPush: &bandav1.AutoPush{}}}, ""}, // from elsewhere, meanwhile
		{delta("er2 ok, h"), "[redacted] ok, "},
		{&bandav1.Event{Kind: &bandav1.Event_AgentText{AgentText: &bandav1.AgentText{}}}, ""},
		{delta("next"), "next"},
	} {
		if s.Event(c.e, []string{"hunter2"}, clean); c.e.GetAgentTextDelta().GetText() != c.want {
			t.Errorf("got %v, want %q", c.e, c.want)
		}
	}
}
