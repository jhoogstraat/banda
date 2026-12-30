package api

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/store/storetest"
	"github.com/jhoogstraat/banda/internal/thread"
)

var kubeconfig sync.Mutex

// testService is a Service on an empty database and a Kubernetes that accepts
// everything; onKube, if set, sees every request to it first.
func testService(t *testing.T, onKube func(r *http.Request, body map[string]any)) *Service {
	t.Helper()
	t.Parallel()
	kube := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any // a JSON patch's list stays nil
		json.Unmarshal(raw, &body)
		if onKube != nil {
			onKube(r, body)
		}
		if body == nil {
			body = map[string]any{}
		}
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodPost {
			w.WriteHeader(http.StatusCreated)
		}
		json.NewEncoder(w).Encode(body)
	}))
	t.Cleanup(kube.Close)
	config := filepath.Join(t.TempDir(), "kubeconfig")
	if err := os.WriteFile(config, fmt.Appendf(nil, `{"apiVersion": "v1", "kind": "Config", "current-context": "x",
		"clusters": [{"name": "x", "cluster": {"server": %q}}], "users": [{"name": "x", "user": {}}],
		"contexts": [{"name": "x", "context": {"cluster": "x", "user": "x"}}]}`, kube.URL), 0o600); err != nil {
		t.Fatal(err)
	}
	kubeconfig.Lock() // sandbox.New reads it; t.Setenv would forbid parallel tests
	os.Setenv("KUBECONFIG", config)
	sb, err := sandbox.New(sandbox.Config{Namespace: "ns", Sizes: sandbox.DefaultSizes})
	kubeconfig.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), storetest.URL(t))
	if err != nil {
		t.Fatal(err)
	}
	s := New(st, sb)
	s.StartPoll = time.Hour // no pods to look at
	s.InboxDelay, s.TeamDelay = 20*time.Millisecond, 20*time.Millisecond
	return s
}

// put stores a thread, alice's unless it says otherwise.
func put(t *testing.T, s *Service, th store.Thread) {
	t.Helper()
	th.OwnerID, th.Mode = cmp.Or(th.OwnerID, "alice"), thread.AgentMode
	th.RepoURL, th.BaseBranch, th.Branch = "https://github.com/o/r", "main", "banda/"+th.ID
	if err := s.store.Create(t.Context(), th); err != nil {
		t.Fatal(err)
	}
}

func get(t *testing.T, s *Service, id string) store.Thread {
	t.Helper()
	got, err := s.store.Get(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

// A tab closed right after "Create" must not leave the thread half started.
func TestCreateOutlivesItsRequest(t *testing.T) {
	ctx, cancel := context.WithCancel(WithUser(t.Context(), "alice"))
	created := false
	s := testService(t, func(r *http.Request, body map[string]any) {
		cancel()
		if body["kind"] == "Sandbox" {
			created = true
		}
	})
	s.CreateThreads(ctx, &bandav1.CreateThreadsRequest{RepoUrl: "https://github.com/o/r", Prompt: "go"})
	threads, err := s.store.List(t.Context(), "alice", "alice")
	if err != nil || len(threads) != 1 {
		t.Fatalf("%d threads, %v", len(threads), err)
	}
	if threads[0].Status != thread.Starting || !created {
		t.Errorf("the thread is %s, its Sandbox created: %v", threads[0].Status, created)
	}
}

// Threads on the team's identity don't run on their owner's login, so
// switching that to the subscription leaves their requests and trust alone.
func TestSubscriptionKeepsTeamThreads(t *testing.T) {
	s := testService(t, nil)
	put(t, s, store.Thread{ID: "team", TeamIdentity: true, State: thread.State{Status: thread.AwaitingInput, Requests: 1, Trusted: true}})
	put(t, s, store.Thread{ID: "own", State: thread.State{Status: thread.AwaitingInput, Requests: 1, Trusted: true}})
	if _, err := s.SetAuthMethod(WithUser(t.Context(), "alice"), &bandav1.SetAuthMethodRequest{Harness: harness,
		AuthMethod: bandav1.AuthMethod_AUTH_METHOD_SUBSCRIPTION}); err != nil {
		t.Fatal(err)
	}
	if got := get(t, s, "team"); got.Requests != 1 || !got.Trusted {
		t.Errorf("the team's thread has %d requests, trusted %v", got.Requests, got.Trusted)
	}
	if got := get(t, s, "own"); got.Requests != 0 || got.Trusted {
		t.Errorf("the owner's thread has %d requests, trusted %v", got.Requests, got.Trusted)
	}
}

// Picking a try settles the others as the Settle button does: also the
// environments that were paused before are deleted in time, and the pick's isn't.
func TestRacePickSettles(t *testing.T) {
	s := testService(t, nil)
	paused := thread.State{Status: thread.Suspended}
	put(t, s, store.Thread{ID: "won", RaceID: "r", EnvPushed: true, State: paused})
	put(t, s, store.Thread{ID: "lost", RaceID: "r", EnvPushed: true, State: paused})
	ctx := WithUser(t.Context(), "alice")
	if _, err := s.SetView(ctx, &bandav1.SetViewRequest{ThreadId: "won", Settled: new(true)}); err != nil {
		t.Fatal(err)
	}
	if get(t, s, "won").EnvDeleteAt == nil {
		t.Fatal("settling schedules no deletion")
	}
	if _, err := s.RacePick(ctx, &bandav1.ThreadRef{ThreadId: "won"}); err != nil {
		t.Fatal(err)
	}
	if at := get(t, s, "won").EnvDeleteAt; at != nil {
		t.Errorf("the pick's environment is deleted at %v", at)
	}
	if get(t, s, "lost").EnvDeleteAt == nil {
		t.Error("the other try's environment is never deleted")
	}
}

// A race that fails halfway starts nothing: the caller sees an error and
// would never look for the tries already running.
func TestCreateIsAllOrNothing(t *testing.T) {
	s := testService(t, nil)
	_, err := s.CreateThreads(WithUser(t.Context(), "alice"), &bandav1.CreateThreadsRequest{RepoUrl: "https://github.com/o/r", Prompt: "go",
		Tries: []*bandav1.RaceTry{{}, {Model: "no\x00model"}}}) // Postgres refuses the second
	if err == nil {
		t.Fatal("it should fail")
	}
	if threads, err := s.store.List(t.Context(), "alice", "alice"); err != nil || len(threads) != 0 {
		t.Errorf("%d threads were started, %v", len(threads), err)
	}
}

// The tries of a race stay in the order they were asked for, whichever did something last.
func TestTriesKeepTheirOrder(t *testing.T) {
	s, ctx := testService(t, nil), WithUser(t.Context(), "alice")
	race, err := s.CreateThreads(ctx, &bandav1.CreateThreadsRequest{Prompt: "go", Tries: []*bandav1.RaceTry{{Model: "1"}, {Model: "2"}, {Model: "3"}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, busy := range race.Threads {
		if err := s.post(ctx, busy.Id, "agent", &bandav1.AgentText{Text: "hm"}); err != nil {
			t.Fatal(err)
		}
		compared, err := s.RaceCompare(ctx, &bandav1.RaceCompareRequest{RaceId: busy.RaceId})
		if err != nil {
			t.Fatal(err)
		}
		listed, err := s.ListThreads(ctx, &bandav1.ListThreadsRequest{Races: true})
		if err != nil {
			t.Fatal(err)
		}
		got := ""
		for _, e := range compared.Entries {
			got += e.Thread.Model
		}
		for _, th := range listed.Threads {
			got += th.Model
		}
		if got != "123123" {
			t.Errorf("after try %s did something, compare and the races list %s", busy.Model, got)
		}
	}
}

type asUser string

func (u asUser) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("X-Banda-User", string(u))
	r.Header.Set("Banda-Contract", strconv.Itoa(int(bandav1.Contract_CONTRACT_CURRENT)))
	return http.DefaultTransport.RoundTrip(r)
}

// client calls s over HTTP as a user.
func client(t *testing.T, s *Service, user string) bandav1connect.ThreadServiceClient {
	t.Helper()
	s.Browser = DevAuth
	server := connect.NewServer(s.Auth, Errors(), s.Keepalives)
	bandav1connect.RegisterThreadServiceHandler(server, s)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, server)
	hs := httptest.NewServer(mux)
	t.Cleanup(hs.Close)
	return bandav1connect.NewThreadServiceClient(connect.NewClient(connecthttp.NewTransport(&http.Client{Transport: asUser(user)}, hs.URL)))
}

// WatchThread sends the thread first, and again when it changed: for
// everyone, for the viewer alone, and at the latest with the keepalive.
func TestWatchThreadSendsTheThread(t *testing.T) {
	s := testService(t, nil)
	s.Keepalive = 500 * time.Millisecond
	put(t, s, store.Thread{ID: "t", Title: "Old", State: thread.State{Status: thread.AwaitingInput}})
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	bob := client(t, s, "bob")
	stream, err := bob.WatchThread(ctx, &bandav1.WatchThreadRequest{ThreadId: "t"})
	if err != nil {
		t.Fatal(err)
	}
	next := func(what string, ok func(*bandav1.Thread) bool) {
		t.Helper()
		for {
			res, err := stream.Receive()
			if err != nil {
				t.Fatalf("%s: %v", what, err)
			}
			if res.Thread != nil {
				if !ok(res.Thread) {
					t.Fatalf("%s: got %v", what, res.Thread)
				}
				return
			}
		}
	}
	if res, err := stream.Receive(); err != nil || res.GetThread().GetTitle() != "Old" {
		t.Fatalf("the thread comes first, got %v, %v", res, err)
	}
	if _, err := s.UpdateThread(WithUser(ctx, "alice"), &bandav1.UpdateThreadRequest{ThreadId: "t", Title: new("New")}); err != nil {
		t.Fatal(err)
	}
	next("renamed", func(th *bandav1.Thread) bool { return th.Title == "New" })
	if _, err := bob.SetView(ctx, &bandav1.SetViewRequest{ThreadId: "t", Settled: new(true)}); err != nil {
		t.Fatal(err)
	}
	next("settled by the viewer", func(th *bandav1.Thread) bool { return th.Settled })
	if _, _, err := s.store.Update(ctx, "t", func(_ *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
		t.Title = "Untold"
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	next("changed without a wake", func(th *bandav1.Thread) bool { return th.Title == "Untold" })

	none, err := bob.WatchThread(ctx, &bandav1.WatchThreadRequest{ThreadId: "none"})
	if err == nil {
		_, err = none.Receive()
	}
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("no such thread: %v", err)
	}
}
