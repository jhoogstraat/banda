// Package redact takes secrets out of what a sandbox sends: the runner does
// it for those it knows, the API for the credentials it handed out.
package redact

import (
	"strings"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protopath"
	"google.golang.org/protobuf/reflect/protorange"
	"google.golang.org/protobuf/reflect/protoreflect"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// Message puts every string and bytes field in m, nested ones too, through f.
func Message(m proto.Message, f func(field protoreflect.Name, s string) string) {
	protorange.Range(m.ProtoReflect(), func(p protopath.Values) error {
		at, in := p.Index(-1), p.Index(-2)
		field := at.Step.FieldDescriptor
		if at.Step.Kind() != protopath.FieldAccessStep {
			field = p.Path.Index(-2).FieldDescriptor // of the list or map
		}
		var v protoreflect.Value
		switch s := at.Value.Interface().(type) {
		case string:
			v = protoreflect.ValueOfString(f(field().Name(), s))
		case []byte:
			v = protoreflect.ValueOfBytes([]byte(f(field().Name(), string(s))))
		default:
			return nil
		}
		switch at.Step.Kind() {
		case protopath.FieldAccessStep:
			in.Value.Message().Set(field(), v)
		case protopath.ListIndexStep:
			in.Value.List().Set(at.Step.ListIndex(), v)
		case protopath.MapIndexStep:
			in.Value.Map().Set(at.Step.MapIndex(), v)
		}
		return nil
	})
}

const tokenChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"

// Stream redacts text that arrives in pieces, which may cut a secret in two.
type Stream struct{ held string }

// Next returns what can be shown now that text arrived, through f. It holds
// back an end that may turn out to be a secret: one that begins like one of
// starts (a secret, or how a kind of token begins), or continues it.
func (s *Stream) Next(text string, starts []string, f func(string) string) string {
	all := s.held + text
	cut := len(all)
	for _, start := range starts {
		if i := strings.LastIndex(all, start); i >= 0 && strings.Trim(all[i+len(start):], tokenChars) == "" {
			cut = min(cut, i)
		}
		for n := min(len(start), len(all)); n > 0; n-- {
			if strings.HasSuffix(all, start[:n]) {
				cut = min(cut, len(all)-n)
				break
			}
		}
	}
	// Not through the middle of a secret that ends the way another begins.
	for cut > 0 && f(all[:cut])+f(all[cut:]) != f(all) {
		cut--
	}
	s.held = all[cut:]
	return f(all[:cut])
}

// Event puts e's text through Next if it is a piece of the agent's reply. Its
// whole text or the turn's end follows the last piece: what is held is dropped.
func (s *Stream) Event(e *bandav1.Event, starts []string, f func(string) string) {
	if d := e.GetAgentTextDelta(); d != nil {
		d.Text = s.Next(d.Text, starts, f)
	} else if e.GetAgentText() != nil || e.GetTurnEnded() != nil {
		s.held = ""
	}
}
