// Package wire is what the API and the runners in the sandboxes share about
// the messages between them.
package wire

import (
	"fmt"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/emptypb"
)

// Contract numbers what a runner and the API may say to each other. Raise it with
// a change that a runner from before it, still in the image its environment was
// started with, would misunderstand: the API then starts that environment again
// on its own image (Service.register). Banda 1.1.0's runners say none.
const Contract = 2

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
