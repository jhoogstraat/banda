package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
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
	sizes, err := sandbox.ParseSizes(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	kubeconfig.Lock() // sandbox.New reads it; t.Setenv would forbid parallel tests
	os.Setenv("KUBECONFIG", config)
	sb, err := sandbox.New(sandbox.Config{Namespace: "ns", Sizes: sizes})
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
	return s
}

// put stores a thread of alice's as it is given, past what Create writes.
func put(t *testing.T, s *Service, th store.Thread) {
	t.Helper()
	th.OwnerID = or(th.OwnerID, "alice")
	th.RepoURL, th.BaseBranch, th.Branch = "https://github.com/o/r", "main", "banda/"+th.ID
	if err := s.store.Create(t.Context(), th); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.store.Update(t.Context(), th.ID, func(_ *store.Store, got *store.Thread) ([]*bandav1.Event, error) {
		got.Requests, got.Trusted, got.EnvPushed, got.AllowedTools = th.Requests, th.Trusted, th.EnvPushed, th.AllowedTools
		return nil, nil
	}); err != nil {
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
	if _, err := s.Settle(ctx, &bandav1.SettleRequest{ThreadId: "won", Settled: true}); err != nil {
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
