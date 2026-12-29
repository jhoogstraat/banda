package api

import (
	"context"
	"encoding/json"
	"maps"
	"path"
	"slices"
	"strings"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// Permission prompts: the runner forwards Claude Code's can_use_tool requests
// as PermissionRequested events and holds them until the answer comes back
// here as a PermissionCommand. The thread remembers which are pending, so the
// inbox can show it as needing input. Only the owner answers (their machine,
// their subscription), or anyone once they trust teammates; a plan only the
// owner approves, since that changes how the agent works from then on.
// A question (AskUserQuestion) is answered the same way, with the answers;
// anyone may vote on it first.

const (
	exitPlanMode    = "ExitPlanMode"
	askUserQuestion = "AskUserQuestion"
)

var (
	permissionModeToProto = map[string]bandav1.PermissionMode{
		"bypass":       bandav1.PermissionMode_PERMISSION_MODE_BYPASS,
		"ask":          bandav1.PermissionMode_PERMISSION_MODE_ASK,
		"accept_edits": bandav1.PermissionMode_PERMISSION_MODE_ACCEPT_EDITS,
		"plan":         bandav1.PermissionMode_PERMISSION_MODE_PLAN,
	}
	permissionModeFromProto = func() map[bandav1.PermissionMode]string {
		m := map[bandav1.PermissionMode]string{}
		for k, v := range permissionModeToProto {
			m[v] = k
		}
		return m
	}()
	errNoPermission = connect.NewError(connect.CodeFailedPrecondition, "this permission request is no longer pending")
)

// newPermissionMode is the mode a new thread is created in: "" (the default)
// when unspecified.
func newPermissionMode(m bandav1.PermissionMode) (string, error) {
	if m == bandav1.PermissionMode_PERMISSION_MODE_UNSPECIFIED {
		return "", nil
	}
	mode, ok := permissionModeFromProto[m]
	if !ok {
		return "", connect.NewError(connect.CodeInvalidArgument, "unknown permission mode")
	}
	return mode, nil
}

func (s *Service) PermissionAnswer(ctx context.Context, req *bandav1.PermissionAnswerRequest) (*emptypb.Empty, error) {
	d := req.Decision
	if d != bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW && d != bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW_ALWAYS &&
		d != bandav1.PermissionDecision_PERMISSION_DECISION_DENY {
		return nil, connect.NewError(connect.CodeInvalidArgument, "decision must be allow, allow always or deny")
	}
	by := user(ctx)
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		if c.conn == nil { // its request died with the environment; reconnecting marks it lost
			return errNotRunning
		}
		res, cmd, err := answerPermission(c.Thread, by, req)
		if err != nil {
			return err
		}
		c.emit(by, res)
		c.tell(command(cmd))
		return nil
	})
	return &emptypb.Empty{}, err
}

// answerPermission applies an answer by `by` to t: who may answer, a plan approval
// switching the mode, a tool allowed from now on.
func answerPermission(t *store.Thread, by string, req *bandav1.PermissionAnswerRequest) (*bandav1.PermissionResolved, *bandav1.PermissionCommand, error) {
	d := req.Decision
	tool, ok := t.Permissions[req.RequestId]
	if !ok {
		return nil, nil, errNoPermission
	}
	plan, question, deny := tool == exitPlanMode, tool == askUserQuestion, d == bandav1.PermissionDecision_PERMISSION_DECISION_DENY
	if plan && t.CheckOwner(by) != nil || !t.Trusts(by) || req.UpdatedInputJson != "" && t.CheckOwner(by) != nil {
		return nil, nil, thread.ErrForbidden
	}
	if req.UpdatedInputJson != "" && (plan || question || deny || !isObject(req.UpdatedInputJson)) {
		return nil, nil, connect.NewError(connect.CodeInvalidArgument, "only an allowed tool call's input can be changed, to a JSON object")
	}
	res := &bandav1.PermissionResolved{Id: req.RequestId, Decision: d, Message: req.Message, UpdatedInputJson: req.UpdatedInputJson}
	switch {
	case plan && !deny:
		mode, ok := permissionModeFromProto[req.Mode]
		if !ok || mode == "plan" {
			return nil, nil, connect.NewError(connect.CodeInvalidArgument, "approving a plan needs the mode to work in")
		}
		t.PermissionMode, res.Mode, res.Decision = mode, req.Mode, bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW
	case question && !deny:
		if d != bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW || len(req.Answers) == 0 {
			return nil, nil, connect.NewError(connect.CodeInvalidArgument, "a question is answered with allow and the answers")
		}
		res.Answers = req.Answers
	case d == bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW_ALWAYS:
		res.Rule = tool
		if req.Rule != "" {
			if !validRule(req.Rule, tool) {
				return nil, nil, connect.NewError(connect.CodeInvalidArgument, `a rule is "Bash(<command>:*)" for Bash or "Edit(<directory>/**)" for edits`)
			}
			res.Rule = req.Rule
		}
		if !slices.Contains(t.AllowedTools, res.Rule) {
			t.AllowedTools = append(t.AllowedTools, res.Rule)
		}
	}
	delete(t.Permissions, req.RequestId)
	return res, &bandav1.PermissionCommand{RequestId: req.RequestId, Decision: res.Decision, Message: req.Message, Mode: res.Mode, AllowedTools: t.AllowedTools,
		Answers: res.Answers, UpdatedInputJson: req.UpdatedInputJson}, nil
}

func isObject(s string) bool {
	var m map[string]any
	return json.Unmarshal([]byte(s), &m) == nil && m != nil
}

// validRule reports whether rule is a narrower "always allow" for tool than
// the whole tool: a command prefix for Bash, a directory of the checkout for
// the edit tools. The runner matches them (cmd/runner/permissions.go).
func validRule(rule, tool string) bool {
	if prefix, ok := strings.CutPrefix(rule, "Bash("); ok && tool == "Bash" {
		prefix, ok = strings.CutSuffix(prefix, ":*)")
		return ok && strings.TrimSpace(prefix) == prefix && prefix != "" && !strings.ContainsAny(prefix, ";&|<>$`()\n\\")
	}
	if dir, ok := strings.CutPrefix(rule, "Edit("); ok && slices.Contains([]string{"Edit", "Write", "MultiEdit", "NotebookEdit"}, tool) {
		dir, ok = strings.CutSuffix(dir, "/**)")
		return ok && dir != "" && !path.IsAbs(dir) && path.Clean(dir) == dir && dir != ".." && !strings.HasPrefix(dir, "../")
	}
	return false
}

func (s *Service) PermissionVote(ctx context.Context, req *bandav1.PermissionVoteRequest) (*emptypb.Empty, error) {
	by := user(ctx)
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		if c.Permissions[req.RequestId] != askUserQuestion {
			return errNoPermission
		}
		c.emit(by, &bandav1.PermissionVoted{Id: req.RequestId, Answers: req.Answers})
		return nil
	})
	return &emptypb.Empty{}, err
}

func (s *Service) PermissionRevoke(ctx context.Context, req *bandav1.PermissionRevokeRequest) (*emptypb.Empty, error) {
	by := user(ctx)
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		if !c.Trusts(by) {
			return thread.ErrForbidden
		}
		if i := slices.Index(c.AllowedTools, req.Rule); i >= 0 {
			c.AllowedTools = slices.Delete(c.AllowedTools, i, i+1)
			c.emit(by, &bandav1.PermissionRevoked{Rule: req.Rule})
			c.configure()
		}
		return nil
	})
	return &emptypb.Empty{}, err
}

// configure sends the thread's permission settings to its runner, if any.
func (c *change) configure() {
	c.tell(command(&bandav1.PermissionCommand{Mode: permissionModeToProto[c.PermissionMode], AllowedTools: c.AllowedTools}))
}

// resolvePermissions resolves every pending request and returns their ids:
// CANCELED when the turn ended without them, LOST when the environment went
// away and the request with it, or DENY with a message the agent sees.
func (c *change) resolvePermissions(d bandav1.PermissionDecision, message string) []string {
	ids := slices.Sorted(maps.Keys(c.Permissions))
	for _, id := range ids {
		c.emit("system", &bandav1.PermissionResolved{Id: id, Decision: d, Message: message})
	}
	c.Permissions = nil
	return ids
}
