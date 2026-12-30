// Command runner runs inside each thread's sandbox pod. It dials the API,
// prepares the environment (setup.go), waits for a Claude Code login and then
// drives one long-lived `claude` process in stream-json mode (agent.go).
// See docs/research/claude-headless.md.
//
// With BANDA_LOGIN_USER_ID set it runs a user's login environment instead:
// only the terminal, plus the login status after each command.
package main

import (
	"cmp"
	"context"
	"errors"
	"log"
	"net"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/wire"
)

var (
	threadID  = os.Getenv("BANDA_THREAD_ID")
	loginUser = os.Getenv("BANDA_LOGIN_USER_ID")
	apiKey    = os.Getenv("BANDA_AUTH_METHOD") == "api_key" // the user chose an API key over their subscription
	teamToken = os.Getenv("ANTHROPIC_IDENTITY_TOKEN_FILE")  // the thread runs on the team's Console identity
	repoURL   = os.Getenv("BANDA_REPO_URL")                 // empty: no repository, work is an empty folder
	work      = filepath.Join(os.Getenv("HOME"), "work")
	base      = "origin/" + os.Getenv("BANDA_BASE_BRANCH")
	// errSetup: preparing the environment failed in a way a restart won't fix,
	// e.g. claude failing to start.
	errSetup = errors.New("setup failed")
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "git-credential" { // git's credential helper, see checkout
		gitCredential(os.Args[2])
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	err := run(ctx)
	if errors.Is(err, errSetup) {
		// run has disconnected, so the thread shows as errored. Stay up instead
		// of crash-looping until Retry or the idle suspend replaces the pod.
		log.Print(err)
		<-ctx.Done()
		return
	}
	if err != nil && ctx.Err() == nil {
		log.Fatal(err) // the container restarts and resumes the session
	}
}

// runner is the connection to the API and what works over it.
type runner struct {
	api    bandav1connect.RunnerServiceClient
	stream interface {
		Send(*bandav1.ConnectRequest) error
		Receive() (*bandav1.ConnectResponse, error)
	}
	sendMu sync.Mutex // the terminal, pushes and claude's output send from their own goroutines

	want atomic.Pointer[settings] // what claude should run with
	// cmds are the prompts, stops and answers for claude: they wait here while setup and the login do.
	// ponytail: past 10,000 the terminal and previews wait too.
	cmds chan *bandav1.ConnectResponse
	term terminal

	pushMu   sync.Mutex
	lastPush *bandav1.AutoPush // as reported
}

func run(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if err := keyClaudeDir(os.Getenv("BANDA_KEY_CLAUDE_DIR")); err != nil { // before anyone gets a terminal here
		return err
	}
	ids.scan(time.Now())

	r := &runner{api: newAPI(), cmds: make(chan *bandav1.ConnectResponse, 10_000)}
	r.want.Store(&settings{os.Getenv("BANDA_MODEL"), os.Getenv("BANDA_EFFORT"), os.Getenv("BANDA_PROFILE"), ""})
	r.term.send = r.send
	defer r.term.close()
	waitForAPI(ctx, os.Getenv("BANDA_API_URL"))
	stream, err := r.api.Connect(ctx)
	if err != nil {
		return err
	}
	defer stream.Close()
	r.stream = stream
	if err := r.send(message(&bandav1.Hello{
		ThreadId: threadID, Token: os.Getenv("BANDA_RUNNER_TOKEN"), LoginUserId: loginUser, Contract: wire.Contract})); err != nil {
		return err
	}
	if loginUser != "" {
		r.term.exited = func() { r.loginStatus(loggedIn(ctx)) }
		r.term.exited()
		r.receive(ctx)
		return nil
	}
	// The API sends its first message once it has taken the stream as this
	// thread's runner: only then does it give git credentials (GitCredential).
	first, err := r.stream.Receive()
	if err != nil {
		return err
	}
	r.take(ctx, first)
	// The terminal works from here on, so the user can log in while the setup
	// waits for it. Losing the API stops claude gracefully and the runner exits.
	// ponytail: no reconnect loop, the container restart is the reconnect (see waitForAPI).
	go func() {
		defer cancel()
		r.receive(ctx)
	}()
	go r.reportPorts(ctx) // the preview works during setup and after it failed
	if err := r.prepare(ctx); err != nil {
		// Reported as a failed step. Stay connected without the agent so the
		// owner can debug in the terminal; exiting would only crash-loop.
		log.Print(err)
		<-ctx.Done()
		return nil
	}
	// The diff as it is now: a folder that just got its repository shows its files as changes.
	if err := r.sendDiff(ctx); err != nil {
		return err
	}
	return r.drive(ctx)
}

// waitForAPI returns once the API takes connections, or after a minute. An API that restarts ends every runner's
// connection, and a runner that then gives up at once is started again only after the kubelet's 10 s and more.
func waitForAPI(ctx context.Context, base string) {
	u, err := url.Parse(base)
	if err != nil {
		return // Connect says what is wrong with it
	}
	addr := net.JoinHostPort(u.Hostname(), cmp.Or(u.Port(), u.Scheme))
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	for ctx.Err() == nil {
		if c, err := new(net.Dialer).DialContext(ctx, "tcp", addr); err == nil {
			c.Close()
			return
		}
		select {
		case <-ctx.Done():
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func (r *runner) receive(ctx context.Context) {
	for {
		msg, err := r.stream.Receive()
		if err != nil {
			log.Print("API connection: ", err)
			return
		}
		r.take(ctx, msg)
	}
}

// take does what the API asks for, without blocking.
func (r *runner) take(ctx context.Context, msg *bandav1.ConnectResponse) {
	answer := func(m *bandav1.ConnectRequest) {
		m.RequestId = msg.RequestId
		r.send(m)
	}
	switch k := msg.Kind.(type) {
	case *bandav1.ConnectResponse_IdTokens:
		ids.write(k.IdTokens.Files)
	case *bandav1.ConnectResponse_Ping:
		go answer(&bandav1.ConnectRequest{Kind: &bandav1.ConnectRequest_Pong{Pong: &emptypb.Empty{}}})
	case *bandav1.ConnectResponse_Prompt, *bandav1.ConnectResponse_Stop, *bandav1.ConnectResponse_Permission:
		r.cmds <- msg
	case *bandav1.ConnectResponse_AgentSettings:
		// Set now so a claude that hasn't started yet starts with them;
		// queued so a running one restarts after the prompts sent before.
		r.want.Store(&settings{k.AgentSettings.Model, k.AgentSettings.Effort, k.AgentSettings.Profile, k.AgentSettings.Session})
		r.cmds <- msg
	case *bandav1.ConnectResponse_Push:
		go func() {
			pushed := r.push(ctx, false)
			if k.Push.Suspend {
				answer(message(pushed))
			} else { // the Push button's answer
				r.notice(pushNotice(pushed))
			}
		}()
	case *bandav1.ConnectResponse_TerminalOpen:
		r.term.open(k.TerminalOpen)
	case *bandav1.ConnectResponse_TerminalInput:
		if in := k.TerminalInput; in.Cols > 0 && in.Rows > 0 {
			r.term.resize(in.Cols, in.Rows)
		} else {
			r.term.input(in.Data)
		}
	case *bandav1.ConnectResponse_TerminalClose:
		r.term.close()
	case *bandav1.ConnectResponse_FileRequest:
		if loginUser == "" { // a login environment has no checkout
			go func() { answer(files(ctx, k.FileRequest)) }()
		}
	case *bandav1.ConnectResponse_TunnelOpen:
		go dialPort(k.TunnelOpen)
	}
}

// message and event wrap what the runner sends.
func message(of proto.Message) *bandav1.ConnectRequest {
	return wire.Set(&bandav1.ConnectRequest{}, of)
}

func event(of proto.Message) *bandav1.Event { return wire.Set(&bandav1.Event{}, of) }

func (r *runner) send(m *bandav1.ConnectRequest) error {
	r.sendMu.Lock()
	defer r.sendMu.Unlock()
	return r.stream.Send(m)
}

func (r *runner) event(e *bandav1.Event) error {
	scrub(e)
	return r.send(message(e))
}

func (r *runner) notice(text string) error {
	return r.event(event(&bandav1.Notice{Text: text}))
}

func (r *runner) loginStatus(ok bool) error {
	return r.send(message(&bandav1.LoginStatus{Harness: "claude", LoggedIn: ok}))
}

func (r *runner) sendDiff(ctx context.Context) error {
	if repoURL == "" {
		return nil
	}
	d, err := diff(ctx)
	if err != nil { // the last one stays
		log.Print("diff: ", err)
		return nil
	}
	return r.send(message(&bandav1.Diff{Diff: clean(d)}))
}
