// Command fake-claude is Claude Code for the end-to-end tests: logged in unless `auth logout` ran, and emitting
// stream-json turns like the real CLI (`mise run contract` checks the runner against the real one; docs/development.md
// lists where this fake still differs). It creates one file per prompt, holding the prompt's stream-json line. Replies
// name the --model and --effort it was started with, and the first line of the profile text in --append-system-prompt
// (what follows Banda's own paragraph), if there is one. It is Go so that it starts at once and needs nothing of the
// machine it runs on but bash and git.
//
// What a prompt says decides the turn (turn below):
//
//	preview           starts a web server instead (the Browser tab), on the port after "preview on :", or 5173
//	commit            also commits the file
//	Retry failed uploads with backoff
//	                  the README screenshot's thread: a real change, tool steps and a natural reply
//	e2e-ask           runs a Bash command (its description holds $E2E_SECRET, for redaction) that asks for permission
//	                  first, unless the mode bypasses, and acts on the answer: it runs the command the answer allowed (it
//	                  may be edited), by default appending to permitted.txt; e2e-cmd:<base64 command> asks for that one
//	e2e-ask-first     asks before it streams the call
//	e2e-plan          proposes a plan in plan mode (ExitPlanMode) and acts on the answer
//	e2e-question      asks two questions (AskUserQuestion, also in bypass mode, like the real CLI) and says
//	                  "Answers: <the answers' JSON>"
//	e2e-enter-plan    enters plan mode itself (EnterPlanMode, which the real CLI allows without asking)
//	e2e-tasks         leaves one of its tasks open. Each turn plans with the task tools (TaskCreate, TaskUpdate), keeping
//	                  the tasks in the CLI's files
//	/compact, /clear  as the real CLI does with these slash commands; its reply to initialize lists two others
//
// Directives a test puts anywhere in a prompt (web/e2e/fixtures.ts has helpers for them):
//
//	e2e-echo          first says "Received: <the prompt's text>", so tests read what reached the agent from the events
//	e2e-auth          says "Auth: team identity" if it started with a federation token file, "Auth: api key" with
//	                  ANTHROPIC_API_KEY, else "Auth: subscription"
//	e2e-hold:<name>   starts the turn (init, a delta, "Holding <name>", a Bash tool call) and keeps it open until
//	                  ~/e2e-release/<name> exists, then goes on with the prompt. It keeps reading stdin: messages queue,
//	                  permission modes apply, and an interrupt ends the turn
//	e2e-retry:<name>  first reports a retry (system/api_retry: overloaded, 3/10) and waits, silent, until
//	                  ~/e2e-release/<name> exists
//	e2e-fold          on a held turn: the messages that arrived while it was held join the turn (each says "Folded a message
//	                  into this turn", and with e2e-echo "Received: …"), and only one result follows, like the real CLI
//	                  folding at a tool boundary
//	e2e-crash:<name>  makes a tool call and exits 1 mid-turn, without a result, once per thread: a redelivered prompt runs
//	                  normally
//	e2e-cost:<usd>    what the turn costs (default 0.01). total_cost_usd adds up over the session and goes on after a
//	                  restart, as TestContractCost shows of the real CLI
//	e2e-recall        says "Its session began with: <prompt>"
//	e2e-deltas:<n>    first streams n text deltas in a burst
//	e2e-spell         first streams "It is $E2E_SECRET." a character at a time, as a model may
//	e2e-noop          replies and ends the turn, changing no file
//	e2e-file:<path>   writes <path> instead of hello<n>.txt
//	e2e-mcp:<tool>:<base64 JSON arguments>
//	                  calls that tool of the Banda MCP server, as the agent would, and says "MCP <tool>: <result text>"
//
// An interrupt gets a result only while a turn runs (a hold), like the real CLI. Messages sent during a turn wait for
// its end. Each result lists the uuids of the prompts it ended (user_message_uuids): its own and those folded into it.
package main

import (
	"bufio"
	"bytes"
	"cmp"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
	"uuid"
)

type obj = map[string]any

// line is what the runner writes to stdin.
type line struct {
	raw       string
	Type      string `json:"type"`
	UUID      string `json:"uuid"`
	RequestID string `json:"request_id"`
	Request   struct {
		Subtype string `json:"subtype"`
		Mode    string `json:"mode"`
	} `json:"request"`
	Response struct {
		RequestID string `json:"request_id"`
		Response  struct {
			Behavior     string `json:"behavior"`
			Message      string `json:"message"`
			UpdatedInput struct {
				Command string          `json:"command"`
				Answers json.RawMessage `json:"answers"`
			} `json:"updatedInput"`
		} `json:"response"`
	} `json:"response"`
	Message struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	text   string   // of the message
	images []string // the media types of its images
}

func parse(raw string) line {
	l := line{raw: raw}
	json.Unmarshal([]byte(raw), &l)
	if json.Unmarshal(l.Message.Content, &l.text) != nil {
		var blocks []struct {
			Type, Text string
			Source     struct {
				MediaType string `json:"media_type"`
			}
		}
		json.Unmarshal(l.Message.Content, &blocks)
		var texts []string
		for _, b := range blocks {
			switch b.Type {
			case "text":
				texts = append(texts, b.Text)
			case "image":
				l.images = append(l.images, b.Source.MediaType)
			}
		}
		l.text = strings.Join(texts, "\n")
	}
	return l
}

// claude is one process of the CLI.
type claude struct {
	in    <-chan line // stdin's lines; closed with it
	queue []line      // read during a turn, for after it

	model, effort, profile string
	mode                   string // the permission mode

	sid        string // its session
	tasks      string // the session's task list, a file per task, as the real CLI keeps it
	transcript string // there from the session's first prompt on: the runner resumes a session that has one

	// Of the running turn:
	cost  float64
	uuids []string
}

var home, _ = os.UserHomeDir()

func configDir() string {
	return cmp.Or(os.Getenv("CLAUDE_CONFIG_DIR"), filepath.Join(home, ".claude"))
}

func main() {
	if len(os.Args) > 2 && os.Args[1] == "auth" {
		auth(os.Args[2])
		return
	}
	term := make(chan os.Signal, 1)
	signal.Notify(term, syscall.SIGTERM)
	go func() { // like the real CLI, which exits by itself (TestContractCost)
		<-term
		os.Exit(143)
	}()
	c := &claude{model: "default", effort: "default", mode: "default"}
	sid := "s"
	for i := 1; i+1 < len(os.Args); i++ {
		switch v := os.Args[i+1]; os.Args[i] {
		case "--session-id", "--resume":
			sid = v
		case "--model":
			c.model = v
		case "--effort":
			c.effort = v
		case "--append-system-prompt":
			_, profile, _ := strings.Cut(v, "\n\n")
			c.profile, _, _ = strings.Cut(profile, "\n")
		default:
			continue
		}
		i++
	}
	c.session(sid)
	if !exists(c.transcript) { // a new session starts at zero
		os.Remove(c.transcript + ".cost")
	}
	in := make(chan line, 1024)
	c.in = in
	go func() {
		defer close(in)
		for r := bufio.NewReader(os.Stdin); ; {
			raw, err := r.ReadString('\n')
			if err != nil {
				return
			}
			in <- parse(strings.TrimSuffix(raw, "\n"))
		}
	}()
	for {
		l, ok := c.next()
		if !ok {
			return
		}
		c.handle(l)
	}
}

func auth(command string) {
	out := filepath.Join(configDir(), ".fake-logged-out")
	switch command {
	case "status":
		if exists(out) {
			os.Exit(1)
		}
	case "login":
		fmt.Println("Open https://claude.ai/fake-login to sign in.")
		os.Remove(out)
		fmt.Println("Login successful.")
	case "logout":
		check(os.WriteFile(out, nil, 0o600))
		fmt.Println("Successfully logged out.")
	}
}

// session works in that session from now on.
func (c *claude) session(id string) {
	c.sid = id
	c.tasks = filepath.Join(configDir(), "tasks", id)
	c.transcript = filepath.Join(configDir(), "projects", cmp.Or(os.Getenv("CLAUDE_CODE_PROJECT_DIR_NAME"), "work"), id+".jsonl")
}

// next is the next line, from those queued during a turn first; false once stdin is closed.
func (c *claude) next() (line, bool) {
	if len(c.queue) > 0 {
		l := c.queue[0]
		c.queue = c.queue[1:]
		return l, true
	}
	l, ok := <-c.in
	return l, ok
}

func (c *claude) handle(l line) {
	switch l.Type {
	case "control_request":
		switch l.Request.Subtype {
		case "interrupt": // idle: no turn to end
			ack(l)
		case "initialize":
			emit(obj{"type": "control_response", "response": obj{"subtype": "success", "request_id": l.RequestID, "response": obj{"commands": []obj{
				{"name": "compact", "description": "Free up context by summarizing the conversation so far", "argumentHint": "<optional custom summarization instructions>", "builtin": true},
				{"name": "init", "description": "Initialize a new CLAUDE.md file with codebase documentation", "argumentHint": "", "builtin": true},
			}, "agents": []any{}, "pid": 1}}})
		case "set_permission_mode":
			c.mode = l.Request.Mode
		}
	case "user":
		c.cost, c.uuids = 0.01, []string{l.UUID}
		if l.text == "/clear" { // another session, as TestContractClear shows of the real CLI
			c.session(uuid.New().String())
			c.cost = 0
		}
		if c.directives(l) {
			c.turn(l)
		}
	}
}

func has(l line, s string) bool { return strings.Contains(l.text, s) }

// arg is what follows the directive in the prompt, "" without one.
func arg(l line, directive, of string) string {
	if m := regexp.MustCompile(directive + ":(" + of + ")").FindStringSubmatch(l.text); m != nil {
		return m[1]
	}
	return ""
}

const name = "[A-Za-z0-9_-]+"

// directives does what the prompt's directives ask for before its turn, and says whether that goes on.
func (c *claude) directives(l line) bool {
	check(os.MkdirAll(filepath.Dir(c.transcript), 0o755))
	if has(l, "e2e-recall") {
		b, _ := os.ReadFile(c.transcript)
		first, _, _ := strings.Cut(string(b), "\n")
		text("Its session began with: " + parse(first).text)
	}
	f, err := os.OpenFile(c.transcript, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	check(err)
	fmt.Fprintln(f, l.raw)
	f.Close()
	if usd := arg(l, "e2e-cost", "[0-9.]+"); usd != "" {
		c.cost, _ = strconv.ParseFloat(usd, 64)
	}
	if has(l, "e2e-echo") {
		text("Received: " + l.text)
	}
	if has(l, "e2e-auth") {
		switch {
		case os.Getenv("ANTHROPIC_IDENTITY_TOKEN_FILE") != "":
			text("Auth: team identity")
		case os.Getenv("ANTHROPIC_API_KEY") != "":
			text("Auth: api key")
		default:
			text("Auth: subscription")
		}
	}
	n, _ := strconv.Atoi(arg(l, "e2e-deltas", "[0-9]+"))
	for range n {
		delta("x")
	}
	if has(l, "e2e-spell") {
		for _, r := range "It is " + os.Getenv("E2E_SECRET") + "." {
			delta(string(r))
		}
	}
	if n := arg(l, "e2e-crash", name); n != "" {
		if crashed := filepath.Join(home, "e2e-crashed", n); !exists(crashed) {
			check(os.MkdirAll(filepath.Dir(crashed), 0o755))
			check(os.WriteFile(crashed, nil, 0o644))
			call("toolu_crash", "Bash", obj{"command": "crash"})
			os.Exit(1)
		}
	}
	if n := arg(l, "e2e-retry", name); n != "" {
		emit(obj{"type": "system", "subtype": "api_retry", "attempt": 3, "max_retries": 10, "retry_delay_ms": 2049, "error_status": 529, "error": "overloaded", "session_id": "s"})
		for !released(n) {
			time.Sleep(poll)
		}
	}
	if n := arg(l, "e2e-hold", name); n != "" && !c.hold(n, has(l, "e2e-fold")) {
		return false
	}
	if tool, args, _ := strings.Cut(arg(l, "e2e-mcp", "[a-z_]+:[A-Za-z0-9+/=]+"), ":"); tool != "" {
		mcp(tool, decode(args))
		c.result()
		return false
	}
	return true
}

const poll = 20 * time.Millisecond

func released(name string) bool { return exists(filepath.Join(home, "e2e-release", name)) }

// hold keeps the turn open until it is released: see e2e-hold and e2e-fold above. False if it was interrupted.
func (c *claude) hold(name string, fold bool) bool {
	c.init()
	delta("Holding")
	text("Holding " + name)
	id := "toolu_hold_" + name
	call(id, "Bash", obj{"command": "wait for " + name})
	for !released(name) {
		select {
		case l, ok := <-c.in:
			switch {
			case !ok:
				os.Exit(0)
			case l.Request.Subtype == "interrupt":
				ack(l)
				output(id, "interrupted", true)
				emit(obj{"type": "result", "subtype": "error_during_execution", "is_error": true, "result": "interrupted", "duration_ms": 1,
					"total_cost_usd": c.total(), "session_id": c.sid, "terminal_reason": "aborted_tools", "user_message_uuids": c.uuids})
				return false
			case l.Request.Subtype == "set_permission_mode":
				c.mode = l.Request.Mode
			case l.Type == "user":
				c.queue = append(c.queue, l)
			}
		case <-time.After(poll):
		}
	}
	output(id, "released", false)
	if fold {
		for more := true; more; { // what was sent before the release
			select {
			case l, ok := <-c.in:
				if more = ok; ok {
					c.queue = append(c.queue, l)
				}
			default:
				more = false
			}
		}
		var kept []line
		for _, l := range c.queue {
			if l.Type != "user" {
				kept = append(kept, l)
				continue
			}
			if has(l, "e2e-echo") {
				text("Received: " + l.text)
			}
			text("Folded a message into this turn")
			c.uuids = append(c.uuids, l.UUID)
		}
		c.queue = kept
	}
	return true
}

// turn is the prompt's turn.
func (c *claude) turn(l line) {
	switch {
	case has(l, "e2e-noop"):
		c.say("Nothing to do")
	case has(l, "Retry failed uploads with backoff"):
		c.readme()
	case l.text == "/clear":
		c.result()
	case strings.HasPrefix(l.text, "/compact"):
		emit(obj{"type": "system", "subtype": "status", "status": "compacting", "session_id": "s"})
		emit(obj{"type": "system", "subtype": "status", "status": nil, "compact_result": "success", "session_id": "s"})
		emit(obj{"type": "system", "subtype": "compact_boundary", "session_id": "s", "compact_metadata": obj{"trigger": "manual", "pre_tokens": 15, "post_tokens": 1133}})
		emit(obj{"type": "user", "message": obj{"role": "user", "content": "<local-command-stdout>Compacted </local-command-stdout>"}, "session_id": "s", "parent_tool_use_id": nil, "isReplay": true})
		c.result()
	case has(l, "e2e-tasks"):
		a, b := c.taskCreate("Read the code", "Reading the code"), c.taskCreate("Write the fix", "Writing the fix")
		c.taskUpdate(a, "completed")
		c.taskUpdate(b, "in_progress")
		c.say("Half done")
	case has(l, "e2e-question"):
		answer, ok := c.tool(unique("toolu_q"), "AskUserQuestion", json.RawMessage(`{"questions":[{"question":"Which database?","header":"Database","options":[{"label":"Postgres","description":"The usual"},{"label":"SQLite","description":"One file"}],"multiSelect":false},{"question":"Which extras?","header":"Extras","options":[{"label":"Cache","description":"Faster reads"},{"label":"Search","description":"Full text"}],"multiSelect":true}]}`),
			"User has answered your questions.", false)
		if ok {
			c.say("Answers: " + compact(answer.Response.Response.UpdatedInput.Answers))
		} else {
			c.say("Not answered: " + answer.Response.Response.Message)
		}
	case has(l, "e2e-enter-plan"):
		call("toolu_enter", "EnterPlanMode", obj{})
		c.mode = "plan"
		output("toolu_enter", "Entered plan mode.", false)
		c.say("Planning now")
	case has(l, "e2e-ask"):
		command := cmp.Or(string(decode(arg(l, "e2e-cmd", "[A-Za-z0-9+/=]+"))), "echo e2e-permitted >> permitted.txt")
		answer, ok := c.tool(unique("toolu_ask"), "Bash", obj{"command": command, "description": "Append a line, not " + os.Getenv("E2E_SECRET")}, "ran", has(l, "e2e-ask-first"))
		if ok {
			run("bash", "-c", cmp.Or(answer.Response.Response.UpdatedInput.Command, command))
			c.say("Ran it")
		} else {
			c.say("Not allowed: " + answer.Response.Response.Message)
		}
	case has(l, "e2e-plan"):
		if c.mode != "plan" {
			c.say("Not in plan mode (" + c.mode + ")")
			return
		}
		// The model calls it with {}; the CLI adds the plan file's text and path.
		answer, ok := c.tool(unique("toolu_plan"), "ExitPlanMode", obj{"plan": "1. Write plan.txt\n2. Done", "planFilePath": "/home/banda/.claude/plans/e2e-plan.md"}, "User has approved your plan.", false)
		if ok {
			c.say("Plan approved")
		} else {
			c.say("Keep planning: " + answer.Response.Response.Message)
		}
	case has(l, "preview"):
		port := cmp.Or(arg(l, "preview on ", "[0-9]+"), "5173")
		site := filepath.Join(home, "site")
		check(os.MkdirAll(filepath.Join(site, "assets"), 0o755))
		check(os.WriteFile(filepath.Join(site, "index.html"), []byte(`<!doctype html><script src="/assets/app.js"></script><p>e2e-preview-page</p>`+"\n"), 0o644))
		check(os.WriteFile(filepath.Join(site, "assets", "app.js"), []byte(`console.log("e2e-preview-asset")`+"\n"), 0o644))
		server := exec.Command("python3", "-m", "http.server", port, "-d", site)
		server.SysProcAttr = &syscall.SysProcAttr{Setsid: true} // it outlives this process
		check(server.Start())
		c.say("Serving on :" + port)
	default:
		c.work(l)
	}
}

// work is the turn of a prompt that asks for nothing special: a file, a plan, a subagent and a few tool calls.
func (c *claude) work(l line) {
	files, _ := filepath.Glob("hello*.txt")
	n := strconv.Itoa(len(files) + 1)
	hello := "hello" + n + ".txt"
	file := cmp.Or(arg(l, "e2e-file", "[A-Za-z0-9_./-]+"), hello)
	check(os.MkdirAll(filepath.Dir(file), 0o755))
	check(os.WriteFile(file, []byte("hello "+n+"\n"+l.raw+"\n"), 0o644))
	if has(l, "commit") {
		commit("hello " + n)
	}
	// Report the image blocks and inlined text files received.
	if inlined := strings.Count(l.text, "Attached file "); len(l.images) > 0 || inlined > 0 {
		text(fmt.Sprintf("Received %d image blocks (%s) and %d text files", len(l.images), strings.Join(l.images, " "), inlined))
	}
	c.init()
	delta("Working on it")
	a, b := c.taskCreate("Look around", "Looking around"), c.taskCreate("Write "+hello, "Writing "+hello)
	c.taskUpdate(a, "in_progress")
	agent := "toolu_agent" + n
	call(agent, "Agent", obj{"description": "Look around", "prompt": "List the files", "subagent_type": "Explore"})
	sub := func(kind string, content ...obj) {
		emit(obj{"type": kind, "message": obj{"role": kind, "content": content}, "parent_tool_use_id": agent})
	}
	sub("user", obj{"type": "text", "text": "List the files"})
	sub("assistant", obj{"type": "tool_use", "id": "toolu_sub" + n, "name": "Bash", "input": obj{"command": "ls", "description": "List files"}})
	sub("user", obj{"tool_use_id": "toolu_sub" + n, "type": "tool_result", "content": "README\n" + hello, "is_error": false})
	sub("assistant", obj{"type": "text", "text": "Two files."})
	output(agent, []obj{{"type": "text", "text": "There are two files: README and " + hello + "."}}, false)
	call("toolu_bash"+n, "Bash", obj{"command": "cat " + hello, "description": "Show the file"})
	output("toolu_bash"+n, "hello "+n, false)
	call("toolu_"+n, "Write", obj{"file_path": hello, "content": "hello " + n + "\n"})
	output("toolu_"+n, "ok", false)
	c.taskUpdate(a, "completed")
	c.taskUpdate(b, "completed")
	reply := "Created " + hello + " with " + c.model + " · " + c.effort
	if c.profile != "" {
		reply += " · " + c.profile
	}
	text(reply)
	c.end(1000)
}

// readme is the thread in the README's screenshots: work that looks like work, on one natural prompt.
func (c *claude) readme() {
	check(os.MkdirAll("src", 0o755))
	check(os.WriteFile("src/upload.ts", []byte(upload), 0o644))
	check(os.WriteFile("README", []byte("Uploads retry up to five times with exponential backoff.\n"), 0o644))
	commit("Retry failed uploads with backoff")
	c.init()
	c.tool("toolu_grep", "Grep", obj{"pattern": `fetch\(`, "path": "src"}, "src/upload.ts:6", false)
	c.tool("toolu_write", "Write", obj{"file_path": "src/upload.ts", "content": "export async function upload(...)"}, "ok", false)
	c.tool("toolu_readme", "Edit", obj{"file_path": "README", "old_string": "Hello World!", "new_string": "Uploads retry up to five times with exponential backoff."}, "ok", false)
	c.tool("toolu_test", "Bash", obj{"command": "pnpm test src/upload.test.ts", "description": "Run the upload tests"}, "9 passed", false)
	text("Uploads now retry instead of giving up on the first flaky connection. `upload` tries up to five times, waiting 1s, 2s, 4s and 8s with jitter, so clients that failed together do not all come back at once. A 4xx stops at once, as a retry would not change it.\n\n" +
		"All 9 tests pass. I left the cap as a constant: `MAX_TRIES` is at the top of the file if five turns out to be too many.")
	c.cost = 0.42
	c.end(52300)
}

const upload = `const MAX_TRIES = 5;

/** Puts the file, retrying what a flaky connection fails. A 4xx won't get better, so it stops there. */
export async function upload(url: string, file: Blob, fetchImpl = fetch) {
	for (let attempt = 1; ; attempt++) {
		const res = await fetchImpl(url, { method: 'PUT', body: file }).catch(() => undefined);
		if (res?.ok) return res;
		if ((res && res.status < 500) || attempt === MAX_TRIES) throw new Error(` + "`upload failed: ${res?.status ?? 'no response'}`" + `);
		await delay(backoff(attempt));
	}
}

/** 1s, 2s, 4s, 8s, with jitter so clients that failed together don't retry together. */
export const backoff = (attempt: number) => 1000 * 2 ** (attempt - 1) * (0.5 + Math.random() / 2);

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
`

// tool makes a tool call, after asking if needed (before the call is streamed if first is set), and gives its result.
func (c *claude) tool(id, tool string, input any, out string, first bool) (answer line, ok bool) {
	if !first {
		call(id, tool, input)
	}
	ok = true
	if c.mode != "bypassPermissions" || tool == "AskUserQuestion" {
		answer = c.ask(id, tool, input)
		ok = answer.Response.Response.Behavior == "allow"
	}
	if first {
		call(id, tool, input)
	}
	if !ok {
		out = answer.Response.Response.Message
	}
	output(id, out, !ok)
	return answer, ok
}

// ask asks like --permission-prompt-tool stdio and waits for the answer.
func (c *claude) ask(id, tool string, input any) line {
	request := unique("perm-")
	emit(obj{"type": "control_request", "request_id": request, "request": obj{"subtype": "can_use_tool", "tool_name": tool, "input": input, "tool_use_id": id, "description": "fake asks"}})
	for {
		l, ok := <-c.in
		switch {
		case !ok:
			os.Exit(0)
		case l.Type == "control_response" && l.Response.RequestID == request:
			return l
		case l.Request.Subtype == "set_permission_mode":
			c.mode = l.Request.Mode
		case l.Type == "user":
			c.queue = append(c.queue, l)
		}
	}
}

// taskCreate is a TaskCreate call and its result; it returns the task's id.
func (c *claude) taskCreate(subject, active string) string {
	check(os.MkdirAll(c.tasks, 0o755))
	mark := filepath.Join(c.tasks, ".highwatermark")
	b, _ := os.ReadFile(mark)
	last, _ := strconv.Atoi(strings.TrimSpace(string(b)))
	id := strconv.Itoa(last + 1)
	check(os.WriteFile(mark, []byte(id), 0o644))
	c.writeTask(id, obj{"id": id, "subject": subject, "description": subject, "activeForm": active, "status": "pending", "blocks": []any{}, "blockedBy": []any{}})
	call("toolu_tc"+id, "TaskCreate", obj{"subject": subject, "description": subject, "activeForm": active})
	c.taskResult("toolu_tc"+id, "Task #"+id+" created successfully: "+subject, obj{"task": obj{"id": id, "subject": subject}})
	return id
}

// taskUpdate is a TaskUpdate call and its result.
func (c *claude) taskUpdate(id, status string) {
	var task obj
	b, err := os.ReadFile(filepath.Join(c.tasks, id+".json"))
	check(err)
	check(json.Unmarshal(b, &task))
	from := task["status"]
	task["status"] = status
	c.writeTask(id, task)
	use := "toolu_tu" + id + "_" + status
	call(use, "TaskUpdate", obj{"taskId": id, "status": status})
	c.taskResult(use, "Updated task #"+id+" status", obj{"success": true, "taskId": id, "updatedFields": []string{"status"}, "statusChange": obj{"from": from, "to": status}})
}

func (c *claude) writeTask(id string, task obj) {
	b, _ := json.Marshal(task)
	tmp := filepath.Join(c.tasks, id+".tmp")
	check(os.WriteFile(tmp, b, 0o644))
	check(os.Rename(tmp, filepath.Join(c.tasks, id+".json")))
}

func (c *claude) taskResult(use, says string, result obj) {
	emit(obj{"type": "user", "message": obj{"role": "user", "content": []obj{{"tool_use_id": use, "type": "tool_result", "content": says}}},
		"parent_tool_use_id": nil, "tool_use_result": result, "session_id": c.sid})
}

// mcp calls a tool of the Banda MCP server: see e2e-mcp above.
func mcp(tool string, args json.RawMessage) {
	id := unique("toolu_mcp")
	call(id, "mcp__banda__"+tool, args)
	out := func() string {
		body, _ := json.Marshal(obj{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": obj{"name": tool, "arguments": args}})
		req, err := http.NewRequest("POST", os.Getenv("BANDA_API_URL")+"/mcp", bytes.NewReader(body))
		check(err)
		req.Header = http.Header{"Authorization": {"Bearer " + os.Getenv("BANDA_RUNNER_TOKEN")}, "X-Banda-Thread": {os.Getenv("BANDA_THREAD_ID")},
			"Content-Type": {"application/json"}, "Accept": {"application/json, text/event-stream"}}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			return err.Error()
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		answer := string(b)
		for l := range strings.Lines(answer) { // as server-sent events
			if data, ok := strings.CutPrefix(l, "data: "); ok {
				answer = data
			}
		}
		var r struct {
			Result struct{ Content []struct{ Text string } }
			Error  struct{ Message string }
		}
		json.Unmarshal([]byte(answer), &r)
		if len(r.Result.Content) > 0 {
			return r.Result.Content[0].Text
		}
		return cmp.Or(r.Error.Message, answer)
	}()
	output(id, out, false)
	text("MCP " + tool + ": " + out)
}

// say ends the turn with a text.
func (c *claude) say(s string) {
	text(s)
	c.result()
}

func (c *claude) result() { c.end(10) }

func (c *claude) end(ms int) {
	emit(obj{"type": "result", "subtype": "success", "is_error": false, "result": "done", "duration_ms": ms, "total_cost_usd": c.total(), "session_id": c.sid, "user_message_uuids": c.uuids})
}

// total is the session's cost so far, this turn's included.
func (c *claude) total() float64 {
	file := c.transcript + ".cost"
	b, _ := os.ReadFile(file)
	t, _ := strconv.ParseFloat(string(b), 64)
	s := strconv.FormatFloat(t+c.cost, 'g', 6, 64)
	check(os.WriteFile(file, []byte(s), 0o644))
	t, _ = strconv.ParseFloat(s, 64)
	return t
}

func (c *claude) init() {
	emit(obj{"type": "system", "subtype": "init", "session_id": "s", "model": c.model})
}

// ack answers a control request with success.
func ack(l line) {
	emit(obj{"type": "control_response", "response": obj{"subtype": "success", "request_id": l.RequestID}})
}

func delta(s string) {
	emit(obj{"type": "stream_event", "event": obj{"type": "content_block_delta", "index": 0, "delta": obj{"type": "text_delta", "text": s}}, "parent_tool_use_id": nil})
}

func text(s string) {
	emit(obj{"type": "assistant", "message": obj{"content": []obj{{"type": "text", "text": s}}}, "parent_tool_use_id": nil})
}

func call(id, tool string, input any) {
	emit(obj{"type": "assistant", "message": obj{"content": []obj{{"type": "tool_use", "id": id, "name": tool, "input": input}}}, "parent_tool_use_id": nil})
}

func output(id string, content any, isError bool) {
	emit(obj{"type": "user", "message": obj{"role": "user", "content": []obj{{"tool_use_id": id, "type": "tool_result", "content": content, "is_error": isError}}}, "parent_tool_use_id": nil})
}

// emit writes a line to stdout.
func emit(v any) {
	e := json.NewEncoder(os.Stdout)
	e.SetEscapeHTML(false)
	check(e.Encode(v))
}

func compact(raw json.RawMessage) string {
	var b bytes.Buffer
	json.Compact(&b, raw)
	return strings.NewReplacer(`\u003c`, "<", `\u003e`, ">", `\u0026`, "&").Replace(b.String())
}

func commit(message string) {
	run("git", "add", "-A")
	run("git", "commit", "-qm", message)
}

// run runs a command for its effect; what it says goes to the log.
func run(command string, args ...string) {
	cmd := exec.Command(command, args...)
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	cmd.Run()
}

func decode(s string) []byte {
	b, _ := base64.StdEncoding.DecodeString(s)
	return b
}

func unique(prefix string) string { return prefix + uuid.New().String()[:8] }

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "fake-claude:", err)
		os.Exit(1)
	}
}
