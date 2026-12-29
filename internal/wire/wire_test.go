package wire

import (
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// Every kind of event and command is found by the type of its message.
func TestSet(t *testing.T) {
	for _, m := range []proto.Message{&bandav1.Event{}, &bandav1.ConnectRequest{}, &bandav1.ConnectResponse{}} {
		seen := map[protoreflect.FullName]bool{"google.protobuf.Empty": true}
		fields := m.ProtoReflect().Descriptor().Oneofs().ByName("kind").Fields()
		for i := range fields.Len() {
			name := fields.Get(i).Message().FullName()
			if seen[name] && name != "google.protobuf.Empty" {
				t.Errorf("%T has two kinds of %s", m, name)
			}
			seen[name] = true
		}
	}
	if e := Set(&bandav1.Event{Actor: "ann"}, &bandav1.Notice{Text: "hi"}); e.Actor != "ann" || e.GetNotice().GetText() != "hi" {
		t.Errorf("got %v", e)
	}
}
