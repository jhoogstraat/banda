// Package kind fills the oneof "kind" that events and the messages between the
// API and a runner have.
package kind

import (
	"fmt"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/emptypb"
)

// Set sets the field of msg's oneof that holds messages like kind. No two do,
// but for the Empty ones: those are set by name.
func Set[M proto.Message](msg M, kind proto.Message) M {
	if _, ok := kind.(*emptypb.Empty); ok {
		panic("which Empty?")
	}
	m := msg.ProtoReflect()
	fields := m.Descriptor().Oneofs().ByName("kind").Fields()
	for i := range fields.Len() {
		if fields.Get(i).Message() == kind.ProtoReflect().Descriptor() {
			m.Set(fields.Get(i), protoreflect.ValueOfMessage(kind.ProtoReflect()))
			return msg
		}
	}
	panic(fmt.Sprintf("%T is no kind of %T", kind, msg))
}
