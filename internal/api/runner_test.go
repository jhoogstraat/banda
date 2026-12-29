package api

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// running stores a thread of alice's and connects a runner to it.
func running(t *testing.T, s *Service, th store.Thread) *conn {
	t.Helper()
	th.RunnerHash = store.TokenHash("token-" + th.ID)
	put(t, s, th)
	r := newConn()
	if err := s.register(t.Context(), th.ID, "", "token-"+th.ID, r); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(r.close)
	return r
}

func ready(newSession bool) *bandav1.ConnectRequest {
	return &bandav1.ConnectRequest{Kind: &bandav1.ConnectRequest_Ready{Ready: &bandav1.Ready{NewSession: newSession}}}
}

func says(kind proto.Message) *bandav1.ConnectRequest {
	return &bandav1.ConnectRequest{Kind: &bandav1.ConnectRequest_Event{Event: event("", kind)}}
}

// prompts are the prompts r was given so far.
func prompts(r *conn) (out []string) {
	for {
		select {
		case msg := <-r.out:
			if p := msg.GetPrompt(); p != nil {
				out = append(out, p.Text)
			}
		default:
			return out
		}
	}
}

// Once a handoff is accepted, nothing of the old owner's pod counts any more:
// its claude must not get the new owner's first prompt.
func TestReplacedRunnerIsIgnored(t *testing.T) {
	s := testService(t, nil)
	r := running(t, s, store.Thread{ID: "t", State: thread.State{Status: thread.Starting, HandoffTo: "bob"}})
	if _, err := s.HandoffAnswer(WithUser(t.Context(), "bob"), &bandav1.HandoffAnswerRequest{ThreadId: "t", Accept: true}); err != nil {
		t.Fatal(err)
	}
	s.received(t.Context(), "t", r, ready(true))
	s.received(t.Context(), "t", r, says(&bandav1.Notice{Text: "still here"}))
	s.lost(t.Context(), "t", r)
	if got := get(t, s, "t"); got.Status != thread.Starting || got.PendingPrompt == "" || got.OwnerID != "bob" {
		t.Errorf("the thread is %s with the prompt %q", got.Status, got.PendingPrompt)
	}
	if n, _ := s.store.Count(t.Context(), "t", "notice"); n != 0 {
		t.Error("the old runner's notice is in the chat")
	}
	if err := s.register(t.Context(), "t", "", "token-t", newConn()); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("the old pod may connect again: %v", err)
	}
}

// The runner of an environment from before an update gets a new environment
// with the thread's volumes; one of the API's own image means a wrong image,
// which mustn't be started over and over.
func TestOutdatedRunnerIsReplaced(t *testing.T) {
	s := testService(t, nil)
	hash := store.TokenHash("old")
	put(t, s, store.Thread{ID: "t", RunnerHash: hash, EnvStartedAt: s.since.Add(-time.Hour), State: thread.State{Status: thread.Working, Turns: 1}})
	if err := s.replaceOutdated(t.Context(), "t", "wrong"); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("with a wrong token: %v", err)
	}
	if err := s.replaceOutdated(t.Context(), "t", "old"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("the runner got %v", err)
	}
	got := get(t, s, "t")
	if got.Status != thread.Starting || got.Turns != 0 || got.RunnerHash == hash {
		t.Errorf("the thread is %s with %d turns, its runner token the same: %v", got.Status, got.Turns, got.RunnerHash == hash)
	}
	if n, _ := s.store.Count(t.Context(), "t", "notice"); n != 1 {
		t.Errorf("%d notices of the lost turn", n)
	}

	put(t, s, store.Thread{ID: "wrong", RunnerHash: hash, EnvStartedAt: time.Now(), State: thread.State{Status: thread.Starting}})
	put(t, s, store.Thread{ID: "paused", RunnerHash: hash, State: thread.State{Status: thread.Suspended}})
	for id, want := range map[string]thread.Status{"wrong": thread.Errored, "paused": thread.Suspended} {
		if err := s.replaceOutdated(t.Context(), id, "old"); err == nil {
			t.Errorf("the runner of %s was taken", id)
		}
		if got := get(t, s, id); got.Status != want || got.RunnerHash != hash {
			t.Errorf("the thread %s is %s", id, got.Status)
		}
	}
}

// A runner is in an untrusted sandbox: it reports what its agent does, not
// what people do, and never frees the agent from asking.
func TestRunnerSaysOnlyItsOwn(t *testing.T) {
	s := testService(t, nil)
	r := running(t, s, store.Thread{ID: "t", PermissionMode: "ask", State: thread.State{Status: thread.Working, Turns: 1}})
	for _, kind := range []proto.Message{
		&bandav1.PermissionModeChanged{Mode: bandav1.PermissionMode_PERMISSION_MODE_BYPASS},
		&bandav1.Message{Text: "as alice"},
		&bandav1.HandoffOffered{ToUserId: "bob"},
		&bandav1.TurnRequestResolved{RequestSeq: 1, Approved: true},
	} {
		s.received(t.Context(), "t", r, says(kind))
	}
	if got := get(t, s, "t"); got.PermissionMode != "ask" || got.LastSeq != 0 {
		t.Errorf("mode %s, %d events", got.PermissionMode, got.LastSeq)
	}
	s.received(t.Context(), "t", r, says(&bandav1.PermissionModeChanged{Mode: bandav1.PermissionMode_PERMISSION_MODE_PLAN}))
	if got := get(t, s, "t"); got.PermissionMode != "plan" || got.LastSeq != 1 {
		t.Errorf("entering plan mode: mode %s, %d events", got.PermissionMode, got.LastSeq)
	}
}

// Prompts reach claude in the order of their events, also one posted while no
// runner is connected (the API restarted) and one while it is getting ready.
func TestPromptsWaitForTheirRunner(t *testing.T) {
	s := testService(t, nil)
	post := func(text string) error {
		_, err := s.SendMessage(WithUser(t.Context(), "alice"), &bandav1.SendMessageRequest{ThreadId: "t", Message: &bandav1.Message{Text: text}})
		return err
	}
	put(t, s, store.Thread{ID: "t", RunnerHash: store.TokenHash("token"), State: thread.State{Status: thread.AwaitingInput, Mode: thread.AgentMode}})
	if err := post("one"); err != nil {
		t.Fatal(err)
	}
	if got := get(t, s, "t"); got.Status != thread.Errored || got.PendingPrompt != "one" {
		t.Fatalf("without a runner the thread is %s, the prompt %q", got.Status, got.PendingPrompt)
	}
	r := newConn()
	if err := s.register(t.Context(), "t", "", "token", r); err != nil {
		t.Fatal(err)
	}
	s.received(t.Context(), "t", r, ready(false))
	if err := post("two"); err != nil {
		t.Fatal(err)
	}
	if got := prompts(r); strings.Join(got, "|") != "one|two" {
		t.Errorf("claude got %q", got)
	}
	if got := get(t, s, "t"); got.Status != thread.Working || got.Turns != 2 || got.PendingPrompt != "" {
		t.Errorf("the thread is %s with %d turns, %q waits", got.Status, got.Turns, got.PendingPrompt)
	}

	// The runner goes, and with it both turns; the next one brings the conversation.
	s.lost(t.Context(), "t", r)
	if got := get(t, s, "t"); got.Status != thread.Errored || got.Turns != 0 {
		t.Errorf("without the runner the thread is %s with %d turns", got.Status, got.Turns)
	}
	r = newConn()
	if err := s.register(t.Context(), "t", "", "token", r); err != nil {
		t.Fatal(err)
	}
	s.received(t.Context(), "t", r, ready(true))
	if err := post("three"); err != nil {
		t.Fatal(err)
	}
	if got := prompts(r); len(got) != 1 || !strings.Contains(got[0], "alice: two") || !strings.HasSuffix(got[0], "three") {
		t.Errorf("a new session got %q", got)
	}
}

// What waits for a runner's answer ends with the runner, and answers find the
// one who asked.
func TestAskEndsWithTheRunner(t *testing.T) {
	r := newConn()
	files := make(chan string, 2)
	for _, path := range []string{"a", "b"} {
		go func() {
			res, err := r.ask(t.Context(), command(&bandav1.FileRequest{Path: path}))
			files <- fmt.Sprint(path, res.GetFileResponse().GetContent(), err)
		}()
	}
	for range 2 {
		msg := <-r.out
		r.answered(&bandav1.ConnectRequest{RequestId: msg.RequestId, Kind: &bandav1.ConnectRequest_FileResponse{
			FileResponse: &bandav1.FileResponse{Content: msg.GetFileRequest().Path}}})
	}
	if a, b := <-files, <-files; a+b != "aa<nil>bb<nil>" && a+b != "bb<nil>aa<nil>" {
		t.Errorf("got %s, %s", a, b)
	}
	start := time.Now()
	go func() { <-r.out; r.close() }()
	if _, err := r.ask(t.Context(), command(&bandav1.Push{Suspend: true})); err != errNotRunning || time.Since(start) > 5*time.Second {
		t.Errorf("after %v: %v", time.Since(start), err)
	}
}

// The runner of an environment that started under Banda 1.1.0 doesn't say which
// request it answers. Its turns run and end, its agent's requests are answered,
// and what waits for an answer fails after a while instead of hanging.
func TestRunnerWithoutRequestIds(t *testing.T) {
	s := testService(t, nil)
	r := running(t, s, store.Thread{ID: "t", State: thread.State{Status: thread.AwaitingInput}})
	ctx := WithUser(t.Context(), "alice")
	s.received(ctx, "t", r, ready(false))
	if _, err := s.SendMessage(ctx, &bandav1.SendMessageRequest{ThreadId: "t", Message: &bandav1.Message{Text: "go"}}); err != nil {
		t.Fatal(err)
	}
	s.received(ctx, "t", r, says(&bandav1.PermissionRequested{Id: "p", ToolName: "Bash"}))
	if _, err := s.PermissionAnswer(ctx, &bandav1.PermissionAnswerRequest{ThreadId: "t", RequestId: "p", Decision: bandav1.PermissionDecision_PERMISSION_DECISION_ALLOW}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Interrupt(ctx, &bandav1.ThreadRef{ThreadId: "t"}); err != nil {
		t.Fatal(err)
	}
	var told []string
	for len(r.out) > 0 {
		told = append(told, strings.TrimPrefix(fmt.Sprintf("%T", (<-r.out).Kind), "*bandav1.ConnectResponse_"))
	}
	if got := strings.Join(told, " "); !strings.HasSuffix(got, "Prompt Permission Stop") {
		t.Errorf("the runner was told %s", got)
	}

	short, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	go func() {
		<-r.out
		s.received(ctx, "t", r, &bandav1.ConnectRequest{Kind: &bandav1.ConnectRequest_FileResponse{FileResponse: &bandav1.FileResponse{Content: "x"}}})
	}()
	if _, err := s.ReadFile(short, &bandav1.ReadFileRequest{ThreadId: "t", Path: "x"}); connect.CodeOf(err) != connect.CodeDeadlineExceeded || !strings.Contains(err.Error(), "did not answer") {
		t.Errorf("reading a file: %v", err)
	}
	s.received(ctx, "t", r, says(&bandav1.TurnEnded{Prompts: 1}))
	if got := get(t, s, "t"); got.Status != thread.AwaitingInput || got.Turns != 0 {
		t.Errorf("after its turn the thread is %s with %d turns", got.Status, got.Turns)
	}
}

// Choosing the login the thread runs on already leaves its environment alone.
func TestSameTeamIdentity(t *testing.T) {
	s := testService(t, nil)
	s.TeamIdentity = true
	running(t, s, store.Thread{ID: "t", TeamIdentity: true, EnvPushed: true, State: thread.State{Status: thread.AwaitingInput, EnvAPIKey: true}})
	set := func(on bool) thread.Status {
		if _, err := s.UpdateThread(WithUser(t.Context(), "alice"), &bandav1.UpdateThreadRequest{ThreadId: "t", TeamIdentity: &on}); err != nil {
			t.Fatal(err)
		}
		return get(t, s, "t").Status
	}
	if st := set(true); st != thread.AwaitingInput {
		t.Errorf("the thread is %s", st)
	}
	if st := set(false); st != thread.Suspended {
		t.Errorf("on another login the thread is %s", st)
	}
}

// A thread that is woken while its environment is scheduled for deletion
// keeps it: Kubernetes is told to start it last.
func TestWakeCancelsDeletion(t *testing.T) {
	var s *Service
	var mu sync.Mutex
	var told []string
	scheduling, woken := make(chan struct{}), make(chan struct{})
	s = testService(t, func(r *http.Request, body map[string]any) {
		if r.Method == http.MethodGet || !strings.Contains(r.URL.Path, "sandboxes") {
			return
		}
		what := "start"
		if spec, _ := body["spec"].(map[string]any); r.Method == http.MethodPatch && spec["shutdownTime"] != nil {
			what = "delete"
			close(scheduling)
			<-woken
		}
		mu.Lock()
		told = append(told, what)
		mu.Unlock()
	})
	put(t, s, store.Thread{ID: "t", EnvPushed: true, State: thread.State{Status: thread.Suspended}})
	ctx := WithUser(t.Context(), "alice")
	done := make(chan error)
	go func() {
		_, err := s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: "t", Settled: new(true)})
		done <- err
	}()
	<-scheduling
	go func() {
		_, err := s.Wake(ctx, &bandav1.ThreadRef{ThreadId: "t"})
		done <- err
	}()
	for get(t, s, "t").Status != thread.Starting {
		time.Sleep(10 * time.Millisecond)
	}
	close(woken)
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if got := get(t, s, "t"); got.EnvDeleteAt != nil || got.Status != thread.Starting {
		t.Errorf("the thread is %s, its environment deleted at %v", got.Status, got.EnvDeleteAt)
	}
	if len(told) < 2 || told[0] != "delete" || told[len(told)-1] != "start" {
		t.Errorf("Kubernetes was told %v", told)
	}
}

// Threads that report to each other, stop, wake and lose their runners all at
// once must not wait for each other. Run it with -race.
func TestChangesDoNotDeadlock(t *testing.T) {
	s := testService(t, nil)
	const n, rounds = 6, 15
	id := func(i int) string { return fmt.Sprint("t", i) }
	runners := make([]*conn, n)
	for i := range n {
		th := store.Thread{ID: id(i), EnvPushed: true, State: thread.State{Status: thread.AwaitingInput, Mode: thread.AgentMode, EnvAPIKey: true}}
		if i > 0 {
			th.ParentID, th.WakeParent = id(i-1), true
		}
		runners[i] = running(t, s, th)
		go func() { // answers pushes and ends turns, like a pod
			r := runners[i]
			for {
				select {
				case <-r.ctx.Done():
					return
				case msg := <-r.out:
					if msg.GetPush() != nil {
						r.answered(&bandav1.ConnectRequest{RequestId: msg.RequestId, Kind: &bandav1.ConnectRequest_Pushed{
							Pushed: &bandav1.AutoPush{State: bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED}}})
					} else if msg.GetPrompt() != nil {
						go s.received(context.Background(), id(i), r, says(&bandav1.TurnEnded{Prompts: 1}))
					}
				}
			}
		}()
	}
	ctx := WithUser(t.Context(), "alice")
	var wg sync.WaitGroup
	for i := range n {
		r := runners[i]
		s.received(ctx, id(i), r, ready(false))
		for _, do := range []func(){
			func() {
				s.SendMessage(ctx, &bandav1.SendMessageRequest{ThreadId: id(i), Message: &bandav1.Message{Text: "go"}})
			},
			func() { s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: id(i), Settled: new(i%2 == 0)}) },
			func() { s.Wake(ctx, &bandav1.ThreadRef{ThreadId: id(i)}) },
			func() { s.received(ctx, id(i), r, says(&bandav1.AgentText{Text: "hm"})) },
			func() { s.noticeOverlaps(ctx, id(i)) },
		} {
			wg.Go(func() {
				for range rounds {
					do()
				}
			})
		}
	}
	wg.Go(func() { time.Sleep(time.Second); runners[1].close(); s.lost(ctx, id(1), runners[1]) })
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Minute):
		t.Fatal("the threads wait for each other")
	}
}
