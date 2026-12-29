package api

import (
	"fmt"
	"testing"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// Who may answer what an agent asks, and what comes of it: ann owns the
// thread, trusting teammates or not.
func TestAnswerPermission(t *testing.T) {
	const (
		allow  = bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW
		always = bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW_ALWAYS
		deny   = bandav1.PermissionDecision_PERMISSION_DECISION_DENY
		edits  = bandav1.PermissionMode_PERMISSION_MODE_ACCEPT_EDITS
	)
	type req = bandav1.PermissionAnswerRequest
	answers := map[string]string{"Which?": "A"}
	for _, x := range []struct {
		what, by string
		trusted  bool
		req      *req
		want     string // the decision, the thread's mode and tools, the answers and input; or "" for refused
	}{
		{"a teammate, untrusted", "bob", false, &req{RequestId: "bash", Decision: allow}, ""},
		{"a teammate, trusted", "bob", true, &req{RequestId: "bash", Decision: deny}, "DENY plan [] map[] "},
		{"an unknown request", "ann", false, &req{RequestId: "gone", Decision: allow}, ""},
		{"always allow", "ann", false, &req{RequestId: "bash", Decision: always}, "ALLOW_ALWAYS plan [Bash] map[] "},
		{"a teammate approves a plan", "bob", true, &req{RequestId: "plan", Decision: allow, Mode: edits}, ""},
		{"a plan without the mode to work in", "ann", true, &req{RequestId: "plan", Decision: allow}, ""},
		{"a plan", "ann", true, &req{RequestId: "plan", Decision: always, Mode: edits}, "ALLOW accept_edits [] map[] "},
		{"a question without answers", "ann", true, &req{RequestId: "ask", Decision: allow}, ""},
		{"a question, always", "ann", true, &req{RequestId: "ask", Decision: always, Answers: answers}, ""},
		{"a question", "bob", true, &req{RequestId: "ask", Decision: allow, Answers: answers}, "ALLOW plan [] map[Which?:A] "},
		{"a rule of two commands", "ann", true, &req{RequestId: "bash", Decision: always, Rule: "Bash(npm test && rm:*)"}, ""},
		{"a rule of another tool", "ann", true, &req{RequestId: "bash", Decision: always, Rule: "Edit(src/**)"}, ""},
		{"a rule outside the checkout", "ann", true, &req{RequestId: "write", Decision: always, Rule: "Edit(../x/**)"}, ""},
		{"a rule of an absolute path", "ann", true, &req{RequestId: "write", Decision: always, Rule: "Edit(/etc/**)"}, ""},
		{"a rule", "ann", true, &req{RequestId: "bash", Decision: always, Rule: "Bash(npm test:*)"}, "ALLOW_ALWAYS plan [Bash(npm test:*)] map[] "},
		{"an input that isn't an object", "ann", true, &req{RequestId: "bash", Decision: allow, UpdatedInputJson: `"ls"`}, ""},
		{"an input of what is denied", "ann", true, &req{RequestId: "bash", Decision: deny, UpdatedInputJson: "{}"}, ""},
		{"a teammate changes the input", "bob", true, &req{RequestId: "bash", Decision: allow, UpdatedInputJson: "{}"}, ""},
		{"a rule and an input", "ann", true, &req{RequestId: "write", Decision: always, Rule: "Edit(src/lib/**)", UpdatedInputJson: `{"a":1}`},
			`ALLOW_ALWAYS plan [Edit(src/lib/**)] map[] {"a":1}`},
	} {
		th := &store.Thread{State: thread.State{OwnerID: "ann", Trusted: x.trusted, APIKey: true, EnvAPIKey: true}, PermissionMode: "plan",
			Permissions: map[string]string{"bash": "Bash", "plan": exitPlanMode, "ask": askUserQuestion, "write": "Write"}}
		res, cmd, err := answerPermission(th, x.by, x.req)
		got := ""
		if err == nil {
			got = fmt.Sprint(res.Decision.String()[len("PERMISSION_DECISION_"):], " ", th.PermissionMode, " ", th.AllowedTools, " ", res.Answers, " ", res.UpdatedInputJson)
			told := fmt.Sprint(cmd.Decision, cmd.Mode, cmd.AllowedTools, cmd.Answers, cmd.UpdatedInputJson)
			if want := fmt.Sprint(res.Decision, res.Mode, th.AllowedTools, res.Answers, res.UpdatedInputJson); told != want || res.Mode != x.req.Mode {
				t.Errorf("%s: the agent is told %s, the chat %s", x.what, told, want)
			}
		}
		if _, pending := th.Permissions[x.req.RequestId]; got != x.want || pending != (err != nil && x.req.RequestId != "gone") {
			t.Errorf("%s: got %q (%v), want %q; still pending: %v", x.what, got, err, x.want, pending)
		}
	}
}
