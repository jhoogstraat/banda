package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// line is the subset of Claude Code's stream-json output we use.
// See docs/research/claude-headless.md.
type line struct {
	Type            string  `json:"type"`
	Subtype         string  `json:"subtype"`
	ParentToolUseID *string `json:"parent_tool_use_id"`
	Message         struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	Event struct {
		Type  string `json:"type"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"delta"`
	} `json:"event"`
	// result
	IsError      bool    `json:"is_error"`
	Result       string  `json:"result"`
	DurationMS   int64   `json:"duration_ms"`
	TotalCostUSD float64 `json:"total_cost_usd"`
	// user: a tool's structured result; the task tools' say a task changed.
	ToolUseResult json.RawMessage `json:"tool_use_result"`
	// The prompts this turn ended (their uuid): its own and those folded into it.
	UserMessageUUIDs []string `json:"user_message_uuids"`
	// system/compact_boundary: "manual" (/compact) or "auto" (the context was full)
	CompactMetadata struct {
		Trigger string `json:"trigger"`
	} `json:"compact_metadata"`
	// system/api_retry
	Error       string `json:"error"`
	Attempt     int32  `json:"attempt"`
	MaxRetries  int32  `json:"max_retries"`
	ErrorStatus int32  `json:"error_status"`
	// control_response to initialize: the slash commands
	Response struct {
		Response struct {
			Commands []struct {
				Name         string `json:"name"`
				Description  string `json:"description"`
				ArgumentHint string `json:"argumentHint"`
			} `json:"commands"`
		} `json:"response"`
	} `json:"response"`
	// control_request (can_use_tool) and control_cancel_request
	RequestID string `json:"request_id"`
	Request   struct {
		Subtype        string          `json:"subtype"`
		ToolName       string          `json:"tool_name"`
		Input          json.RawMessage `json:"input"`
		ToolUseID      string          `json:"tool_use_id"`
		DecisionReason string          `json:"decision_reason"`
		Description    string          `json:"description"`
	} `json:"request"`
}

type block struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	Thinking  string          `json:"thinking"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

// authErrors are api_retry categories that mean the user must log in again.
var authErrors = map[string]bool{"authentication_failed": true, "oauth_org_not_allowed": true, "account_on_hold": true, "billing_error": true}

// translate maps one stream-json line to Banda events. authFailed reports a
// retry loop caused by a bad login, which the caller should interrupt.
// A subagent's (Task tool's) lines carry parent_tool_use_id: only its tool
// calls and results are kept, tagged with the parent call, so the chat can nest
// them. Its prompt, text and deltas are dropped; the Task result has its answer.
func translate(raw []byte) (events []*bandav1.Event, turnEnded, authFailed bool) {
	var l line
	if json.Unmarshal(raw, &l) != nil {
		return nil, false, false
	}
	sub := l.ParentToolUseID != nil
	parent := ""
	if sub {
		parent = *l.ParentToolUseID
	}
	switch l.Type {
	case "stream_event":
		if !sub && l.Event.Type == "content_block_delta" && l.Event.Delta.Type == "text_delta" {
			events = append(events, &bandav1.Event{Kind: &bandav1.Event_AgentTextDelta{AgentTextDelta: &bandav1.AgentTextDelta{Text: l.Event.Delta.Text}}})
		}
	case "assistant", "user":
		var blocks []block
		if json.Unmarshal(l.Message.Content, &blocks) != nil {
			return nil, false, false // plain string content is our own prompt echoed back
		}
		for _, b := range blocks {
			if sub && b.Type != "tool_use" && b.Type != "tool_result" {
				continue
			}
			switch b.Type {
			case "text":
				events = append(events, &bandav1.Event{Kind: &bandav1.Event_AgentText{AgentText: &bandav1.AgentText{Text: b.Text}}})
			case "thinking":
				if b.Thinking != "" {
					events = append(events, &bandav1.Event{Kind: &bandav1.Event_AgentThinking{AgentThinking: &bandav1.AgentThinking{Text: b.Thinking}}})
				}
			case "tool_use":
				events = append(events, &bandav1.Event{Kind: &bandav1.Event_ToolCall{ToolCall: &bandav1.ToolCall{Id: b.ID, Name: b.Name, InputJson: string(b.Input), ParentToolCallId: parent}}})
			case "tool_result":
				events = append(events, &bandav1.Event{Kind: &bandav1.Event_ToolResult{ToolResult: &bandav1.ToolResult{ToolCallId: b.ToolUseID, Output: text(b.Content), IsError: b.IsError}}})
			}
		}
		var task struct {
			Task   json.RawMessage `json:"task"`
			TaskID string          `json:"taskId"`
		}
		if json.Unmarshal(l.ToolUseResult, &task) == nil && (task.Task != nil || task.TaskID != "") {
			events = append(events, &bandav1.Event{Kind: &bandav1.Event_PlanChanged{PlanChanged: &bandav1.PlanChanged{Items: plan()}}})
		}
	case "result":
		if sub {
			return nil, false, false
		}
		te := &bandav1.TurnEnded{IsError: l.IsError, DurationMs: l.DurationMS, CostUsd: l.TotalCostUSD}
		if l.IsError {
			te.Error = l.Result
		}
		return []*bandav1.Event{{Kind: &bandav1.Event_TurnEnded{TurnEnded: te}}}, true, false
	case "system":
		if l.Subtype == "api_retry" && authErrors[l.Error] {
			return nil, false, true
		}
		if l.Subtype == "compact_boundary" {
			why := ""
			if l.CompactMetadata.Trigger == "auto" {
				why = " (it was full)"
			}
			events = append(events, &bandav1.Event{Kind: &bandav1.Event_Notice{Notice: &bandav1.Notice{
				Text: "Context compacted" + why + ": the agent now works from a summary of the conversation before this point."}}})
		}
		if l.Subtype == "api_retry" {
			events = append(events, &bandav1.Event{Kind: &bandav1.Event_AgentRetrying{AgentRetrying: &bandav1.AgentRetrying{
				Attempt: l.Attempt, MaxRetries: l.MaxRetries, Error: l.Error, ErrorStatus: l.ErrorStatus}}})
		}
	case "rate_limit_event":
		// ponytail: logged, not mapped. Only a subscription session sends it and none has
		// been seen at a rejection yet (docs/research/claude-headless.md §6): map it to a
		// per-person limit once dogfooding captures one from the pod's log.
		log.Print("claude rate_limit_event: ", string(raw))
	case "control_request": // the CLI asks the host; other subtypes are answered by the caller
		if r := l.Request; r.Subtype == "can_use_tool" {
			events = append(events, &bandav1.Event{Kind: &bandav1.Event_PermissionRequested{PermissionRequested: &bandav1.PermissionRequested{
				Id: l.RequestID, ToolCallId: r.ToolUseID, ToolName: r.ToolName, InputJson: string(r.Input), Reason: cmp.Or(r.DecisionReason, r.Description)}}})
		}
	case "control_response":
		if cs := l.Response.Response.Commands; cs != nil { // initialize's reply
			sc := &bandav1.SlashCommands{}
			for _, c := range cs {
				sc.Commands = append(sc.Commands, &bandav1.SlashCommand{Name: c.Name, Description: c.Description, ArgumentHint: c.ArgumentHint})
			}
			events = append(events, &bandav1.Event{Kind: &bandav1.Event_SlashCommands{SlashCommands: sc}})
		}
	case "control_cancel_request":
		events = append(events, &bandav1.Event{Kind: &bandav1.Event_PermissionResolved{PermissionResolved: &bandav1.PermissionResolved{
			Id: l.RequestID, Decision: bandav1.PermissionDecision_PERMISSION_DECISION_CANCELED}}})
	}
	return events, false, false
}

// plan is the session's task list as the CLI keeps it, one file per task
// (<config>/tasks/<session>/<id>.json), in the order they were created. The
// task tools change one task per call, so the files are the whole list, also
// after a restart. See docs/research/claude-headless.md §3.
func plan() []*bandav1.PlanItem {
	files, _ := filepath.Glob(filepath.Join(configDir(), "tasks", sessionID(threadID+os.Getenv("BANDA_SESSION_KEY")), "*.json"))
	type task struct {
		ID, Subject, Status, ActiveForm string
	}
	var tasks []task
	for _, f := range files {
		var t task
		if b, err := os.ReadFile(f); err == nil && json.Unmarshal(b, &t) == nil && t.Status != "deleted" {
			tasks = append(tasks, t)
		}
	}
	slices.SortFunc(tasks, func(a, b task) int { return cmp.Or(cmp.Compare(len(a.ID), len(b.ID)), cmp.Compare(a.ID, b.ID)) })
	items := []*bandav1.PlanItem{}
	for _, t := range tasks {
		items = append(items, &bandav1.PlanItem{Content: t.Subject, Status: t.Status, ActiveForm: t.ActiveForm})
	}
	return items
}

// endedPrompts is how many prompts a result ended. The result's
// queued_turn_count stays 0 while a prompt waits for its own turn.
func endedPrompts(raw []byte) int {
	var l line
	json.Unmarshal(raw, &l)
	return len(l.UserMessageUUIDs)
}

// unsupportedRequest reports the id of a control request from the CLI that
// Banda doesn't answer (anything but can_use_tool), so the caller can refuse it.
func unsupportedRequest(raw []byte) (string, bool) {
	var l line
	if json.Unmarshal(raw, &l) != nil || l.Type != "control_request" || l.Request.Subtype == "can_use_tool" {
		return "", false
	}
	return l.RequestID, true
}

// userMessage is the stream-json user message for a prompt: plain text, or a
// text block followed by base64 image blocks (Messages API content). Its uuid
// comes back in the user_message_uuids of the result that ends it.
func userMessage(p *bandav1.Prompt) map[string]any {
	var content any = p.Text
	if len(p.Images) > 0 {
		blocks := []map[string]any{{"type": "text", "text": p.Text}}
		for _, img := range p.Images {
			// []byte marshals as standard base64.
			blocks = append(blocks, map[string]any{"type": "image", "source": map[string]any{"type": "base64", "media_type": img.MediaType, "data": img.Data}})
		}
		content = blocks
	}
	return map[string]any{"type": "user", "uuid": sessionID(rand.Text()), "message": map[string]any{"role": "user", "content": content}}
}

// text flattens tool_result content, which is a string or a list of blocks.
func text(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var blocks []block
	json.Unmarshal(raw, &blocks)
	var parts []string
	for _, b := range blocks {
		if b.Type == "text" {
			parts = append(parts, b.Text)
		} else {
			parts = append(parts, "["+b.Type+"]")
		}
	}
	return strings.Join(parts, "\n")
}

type claudeProc struct {
	cmd    *exec.Cmd
	stdout io.Reader
	mu     sync.Mutex
	stdin  io.WriteCloser
	// newSession: there was no transcript to resume.
	newSession bool
}

func startClaude(ctx context.Context, s settings) (*claudeProc, error) {
	args := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		"--include-partial-messages",
		// Permission prompts come to the runner as control requests (permissions.go). The API sets
		// the thread's mode once the runner is ready; bypass must be allowed for it to be one.
		"--permission-mode", "default", "--permission-prompt-tool", "stdio", "--allow-dangerously-skip-permissions"}
	if s.model != "" {
		args = append(args, "--model", s.model)
	}
	if s.effort != "" {
		args = append(args, "--effort", s.effort)
	}
	// Neither flag is restored on --resume, so both are always passed.
	mcpConfig, _ := json.Marshal(map[string]any{"mcpServers": map[string]any{"banda": map[string]any{
		"type": "http", "url": os.Getenv("BANDA_API_URL") + "/mcp",
		"headers": map[string]string{"Authorization": "Bearer " + os.Getenv("BANDA_RUNNER_TOKEN"), "X-Banda-Thread": threadID},
	}}})
	where := "on git branch " + os.Getenv("BANDA_BRANCH")
	if repoURL == "" {
		where = "without a repository: your working directory started empty and lives only in this thread's environment"
	}
	prompt := fmt.Sprintf(
		"You are running inside Banda thread %s %s. Teammates and other agents may post messages into this thread; they appear in your prompt with their name. "+
			"The banda MCP server's tools, listed in its instructions, let you see and search the team's other threads, post into them and start sub-threads.",
		threadID, where)
	if ids.dir != "" {
		prompt += " " + ids.dir + " holds short-lived OIDC identity tokens naming this thread's owner, a file per audience the team configured (often none), " +
			"which the team's secret managers and clouds accept in place of stored credentials; Banda refreshes them, so read the file each time and never print one."
	}
	if p := profileText(s.profile); p != "" {
		prompt += "\n\n" + p
	}
	// The CLI records the system prompt on a session's first request and resends that record on
	// resume, so without snapshot off a switched profile would never reach the model.
	args = append(args, "--mcp-config", string(mcpConfig), "--append-system-prompt", prompt, "--system-prompt-snapshot", "off")
	sid := sessionID(threadID + os.Getenv("BANDA_SESSION_KEY"))
	resume := hasTranscript(sid)
	if resume {
		args = append(args, "--resume", sid)
	} else {
		args = append(args, "--session-id", sid)
	}

	cmd := claudeCmd(ctx, args...)
	// Subagents and Bash default to the background otherwise: one then ends after its
	// turn and starts a turn of its own, which no prompt asked for and an idle suspend
	// cuts short. See docs/research/claude-headless.md §3.
	// -p offers no TodoWrite; this offers the task tools, the plan (docs/research/claude-headless.md §3).
	cmd.Env = append(os.Environ(), "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1", "CLAUDE_CODE_ENABLE_TODO_TOOLS=1")
	cmd.Dir = work
	cmd.Stderr = os.Stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	c := &claudeProc{cmd: cmd, stdout: stdout, stdin: stdin, newSession: !resume}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	// Its reply lists the slash commands, for the owner's composer (translate).
	return c, c.write(controlRequest(map[string]any{"subtype": "initialize", "hooks": nil}))
}

//go:embed profiles
var profiles embed.FS

// profileText is the profile's text, appended to the system prompt: the
// repo's .banda/profiles/<name>.md, else the built-in (the API sends only
// their names). Read at every start, so an edit applies on the next restart;
// through os.Root (see files), so a symlink can't pull the owner's Claude
// login into the prompt.
func profileText(name string) string {
	text, err := profiles.ReadFile("profiles/" + name + ".md")
	if err != nil {
		return ""
	}
	if root, err := os.OpenRoot(work); err == nil {
		if repo, err := root.ReadFile(".banda/profiles/" + name + ".md"); err == nil {
			text = repo
		}
		root.Close()
	}
	return strings.TrimSpace(string(text))
}

// claudeCmd never kills claude outright: a kill during a token refresh logs
// the user out of every pod. The pod's grace period is 90s.
func claudeCmd(ctx context.Context, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, "claude", args...)
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 80 * time.Second
	return cmd
}

// write sends one stream-json line. A malformed line kills claude, so only
// ever write marshalled values.
func (c *claudeProc) write(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	_, err = c.stdin.Write(append(b, '\n'))
	return err
}

func (c *claudeProc) interrupt() error {
	return c.write(controlRequest(map[string]any{"subtype": "interrupt"}))
}

func controlRequest(req map[string]any) map[string]any {
	return map[string]any{"type": "control_request", "request_id": rand.Text(), "request": req}
}

// sessionID derives a stable UUID from the thread id (and BANDA_SESSION_KEY,
// which changes with each handoff), so a restarted runner resumes the same
// Claude Code session.
func sessionID(thread string) string {
	h := sha256.Sum256([]byte(thread))
	h[6] = h[6]&0x0f | 0x40
	h[8] = h[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", h[0:4], h[4:6], h[6:8], h[8:10], h[10:16])
}

func hasTranscript(sid string) bool {
	m, _ := filepath.Glob(filepath.Join(configDir(), "projects", "*", sid+".jsonl"))
	return len(m) > 0
}

// keyClaudeDir prepares the config dir of a thread that doesn't run on its
// owner's subscription (dir, on the home volume; the API sets it in every
// thread). A handoff leaves the old owner's beside it, with their settings
// and whatever login they put there: deleted before the new owner gets in.
func keyClaudeDir(dir string) error {
	if dir == "" { // a login environment
		return nil
	}
	others, err := os.ReadDir(filepath.Dir(dir))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	for _, o := range others {
		if o.Name() == filepath.Base(dir) {
			continue
		}
		path := filepath.Join(filepath.Dir(dir), o.Name())
		// A read-only folder (a module cache in a plugin) keeps its files.
		filepath.WalkDir(path, func(p string, d fs.DirEntry, _ error) error {
			if d != nil && d.IsDir() {
				os.Chmod(p, 0o700)
			}
			return nil
		})
		if err := os.RemoveAll(path); err != nil {
			return err
		}
	}
	if configDir() != dir {
		return nil
	}
	return os.MkdirAll(dir, 0o700)
}

func configDir() string {
	return cmp.Or(os.Getenv("CLAUDE_CONFIG_DIR"), filepath.Join(os.Getenv("HOME"), ".claude"))
}
