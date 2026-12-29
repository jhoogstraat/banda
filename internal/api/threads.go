package api

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

func (s *Service) CreateThreads(ctx context.Context, req *bandav1.CreateThreadsRequest) (*bandav1.ThreadList, error) {
	if req.ParentId != "" {
		parent, err := s.store.Get(ctx, req.ParentId)
		if err != nil {
			return nil, err
		}
		children, err := s.spawn(ctx, parent, user(ctx), user(ctx), req, false)
		return threadList(children), err
	}
	mode, err := newPermissionMode(req.PermissionMode)
	if err != nil {
		return nil, err
	}
	threads, err := s.create(ctx, store.Thread{State: thread.State{OwnerID: user(ctx)}, RepoURL: req.RepoUrl,
		BaseBranch: req.BaseBranch, Profile: req.Profile, PermissionMode: mode}, user(ctx), req)
	return threadList(threads), err
}

func threadList(threads []store.Thread) *bandav1.ThreadList {
	res := &bandav1.ThreadList{}
	for _, t := range threads {
		res.Threads = append(res.Threads, toProto(t))
	}
	return res
}

// create starts a thread per try of req with its prompt and attachments as the
// first message, posted by `by`. Everything else comes from t (see startTries).
func (s *Service) create(ctx context.Context, t store.Thread, by string, req *bandav1.CreateThreadsRequest) ([]store.Thread, error) {
	first := &bandav1.Message{Text: req.Prompt, Attachments: req.Attachments}
	var err error
	if t.PendingPrompt, t.PendingImages, err = s.firstPrompt(ctx, first, by); err != nil {
		return nil, err
	}
	t.Title = title(first.Text)
	return s.startTries(ctx, t, by, first, req.Tries)
}

const maxTries = 4

// startTries starts t once per try, with the try's model and effort where it
// names them, and first (if any) as its first message, posted by `by` (the
// owner, or the agent that spawned it). Several share a race id. It sets the
// ids and branches, and the defaults for what t leaves empty (the owner's from
// Settings, else Banda's). They are stored together or not at all.
func (s *Service) startTries(ctx context.Context, t store.Thread, by string, first *bandav1.Message, tries []*bandav1.RaceTry) ([]store.Thread, error) {
	if len(tries) == 0 {
		tries = []*bandav1.RaceTry{{}}
	}
	if len(tries) > maxTries {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("at most %d tries", maxTries))
	}
	if len(tries) > 1 {
		t.RaceID = strings.ToLower(rand.Text())
	}
	d, err := s.store.Defaults(ctx, t.OwnerID)
	if err != nil {
		return nil, err
	}
	t.Status, t.Mode, t.BaseBranch = thread.Starting, thread.AgentMode, or(t.BaseBranch, "main")
	t.PermissionMode, t.Profile = or(t.PermissionMode, or(d.PermissionMode, "bypass")), or(t.Profile, d.Profile)
	// Here, so forks of a thread created with a credentialed URL are refused too.
	if err := checkRepoURL(t.RepoURL); err != nil {
		return nil, err
	}
	if err := checkProfile(t.Profile); err != nil {
		return nil, err
	}
	started := make([]store.Thread, len(tries))
	events := make([][]*bandav1.Event, len(tries))
	ctx = context.WithoutCancel(ctx) // a closed tab must not leave them half started
	err = s.store.Tx(ctx, func(tx *store.Store) error {
		for i, try := range tries {
			next := t
			next.Model, next.Effort = or(or(try.Model, t.Model), or(d.Model, "claude-opus-5-5")), or(or(try.Effort, t.Effort), or(d.Effort, "high"))
			if len(tries) > 1 {
				next.Title += fmt.Sprintf(" (%d/%d)", i+1, len(tries))
			}
			next.ID = strings.ToLower(rand.Text())
			next.Branch = "banda/" + next.ID
			if t.RepoURL == "" {
				next.BaseBranch, next.Branch = "", ""
			}
			if err := tx.Create(ctx, next); err != nil {
				return err
			}
			var err error
			started[i], events[i], err = tx.Update(ctx, next.ID, func(_ *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
				if first == nil {
					return nil, nil
				}
				t.DeliveredSeq = t.LastSeq + 1 // the pending prompt holds it
				return []*bandav1.Event{messageEvent(by, first)}, nil
			})
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	var wg sync.WaitGroup
	for i, t := range started {
		s.broadcast(t.ID, events[i])
		wg.Go(func() { s.provision(ctx, t) })
	}
	wg.Wait()
	return started, nil
}

// firstPrompt is a new thread's first prompt, from its first message (whose
// attachments it checks): text files inlined, images named in the text and
// returned as ids, which wait with the prompt while the environment starts.
func (s *Service) firstPrompt(ctx context.Context, m *bandav1.Message, by string) (string, []string, error) {
	if strings.TrimSpace(m.Text) == "" {
		return "", nil, connect.NewError(connect.CodeInvalidArgument, "prompt is required")
	}
	if err := s.checkAttachments(ctx, m, by, ""); err != nil {
		return "", nil, err
	}
	texts, err := textAttachments(ctx, s.store, []*bandav1.Message{m})
	if err != nil {
		return "", nil, err
	}
	prompt, images := messageBody(m, texts)
	return prompt, images, nil
}

// scpLike is git's short ssh form, user@host:path.
var scpLike = regexp.MustCompile(`^\w[\w.~-]*@\w[\w.-]*:[\w./~-]+$`)

// checkRepoURL accepts only URLs that git clones plainly: anything else may
// reach git as a transport that runs commands (ext::) or as an option. It
// refuses credentials in an https URL: everyone sees a thread's repository,
// forks reuse it, and the runner redacts only GIT_TOKEN. It refuses whitespace
// and shell characters, which no git host needs and which would land in the
// shell and CEL of Settings' identity recipes. Empty is no repository.
func checkRepoURL(repo string) error {
	if repo == "" || scpLike.MatchString(repo) {
		return nil
	}
	u, err := url.Parse(repo) // refuses control characters
	if err != nil || !slices.Contains([]string{"https", "http", "ssh", "git", "file"}, u.Scheme) || u.Opaque != "" || u.Host == "" && u.Scheme != "file" {
		return connect.NewError(connect.CodeInvalidArgument, "the repository must be an https, http, ssh, git or file URL, or user@host:path")
	}
	if (u.Scheme == "https" || u.Scheme == "http") && u.User != nil {
		return connect.NewError(connect.CodeInvalidArgument, "the repository URL must not contain credentials: connect GitHub, or add a GIT_TOKEN secret, in Settings instead")
	}
	if strings.ContainsAny(repo, " \t\r\n`$;&|<>()\\\"'*?[]{}!#") {
		return connect.NewError(connect.CodeInvalidArgument, "the repository URL must not contain whitespace, quotes, backslashes or any of $`;&|<>()*?[]{}!#")
	}
	return nil
}

func (s *Service) provision(ctx context.Context, t store.Thread) {
	// Ensure also cancels a scheduled deletion, or recreates a deleted environment.
	if err := s.store.ResetEnv(ctx, t.ID); err != nil {
		slog.Error("cancel environment deletion", "thread", t.ID, "err", err)
	}
	// Ensure replaces a running pod; its runner's disconnect is expected, and
	// everything bound to that runner ends now.
	s.mu.Lock()
	if r := s.runners[t.ID]; r != nil {
		r.tunnels.CloseAll()
	}
	delete(s.runners, t.ID)
	delete(s.waits, t.ID)
	s.closeTerminal(t.ID)
	s.previewChanged(t.ID)
	s.mu.Unlock()
	st, err := s.store.Settings(ctx, t.OwnerID, harness)
	var secrets []string
	if err == nil {
		secrets, err = s.store.SecretNames(ctx, t.OwnerID)
	}
	var git store.GitIdentity // the owner's: after a handoff, the new owner's
	if err == nil {
		git, err = s.store.GitIdentity(ctx, t.OwnerID)
	}
	if err == nil {
		method := st.AuthMethod
		if t.TeamIdentity {
			method = sandbox.AuthTeam
		}
		var token string // a new one for every pod: an old pod's can't connect any more
		if token, err = s.store.NewRunnerToken(ctx, t.ID, method != "subscription"); err == nil {
			err = s.sandboxes.Ensure(ctx, t, token, method, secrets, git)
		}
	}
	if err != nil {
		slog.Error("provision sandbox", "thread", t.ID, "err", err)
		s.applyBecause(ctx, t.ID, thread.EnvLost{}, reasonProvision)
		return
	}
	s.watchStart(t.ID)
}

// watchStart looks at a starting thread's pod every StartPoll until the
// runner connects or the thread leaves starting: viewers get what
// Kubernetes says it waits on (EnvWaiting, ephemeral like the agent's
// retries), and a start that can't succeed by itself ends as errored with
// that reason (see sandbox.Waiting), as does one without a runner
// StartDeadline after it began, by the store's clock so an API restart
// doesn't renew it. One watch per thread; a new start resets its clock, so the
// pod from before it isn't judged.
func (s *Service) watchStart(id string) {
	s.mu.Lock()
	_, watched := s.starts[id]
	s.starts[id] = time.Now()
	s.mu.Unlock()
	if !watched {
		go s.watchStarting(context.Background(), id)
	}
}

func (s *Service) watchStarting(ctx context.Context, id string) {
	last := "" // what Kubernetes last said, for the deadline's message
	for {
		time.Sleep(s.StartPoll)
		s.mu.Lock()
		since := s.starts[id]
		_, up := s.runners[id]
		s.mu.Unlock()
		t, err := s.store.Get(ctx, id)
		if err != nil || t.Status != thread.Starting {
			s.mu.Lock()
			done := s.starts[id].Equal(since) // else it started again since: look again
			if done {
				delete(s.starts, id)
				delete(s.waits, id)
			}
			s.mu.Unlock()
			if done {
				return
			}
			continue
		}
		if up {
			s.showWaiting(id, "") // its setup still runs
			continue
		}
		if time.Since(since) < s.StartPoll {
			continue
		}
		why, failed, err := s.sandboxes.Waiting(ctx, id, false)
		if err != nil {
			slog.Error("look at starting environment", "thread", id, "err", err)
		}
		last = or(why, last)
		if !failed && time.Since(t.EnvStartedAt) > s.StartDeadline {
			why, failed = s.tooLong(last), true
		}
		if failed {
			_, events, err := s.store.Update(ctx, id, func(_ *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
				if t.Status != thread.Starting {
					return nil, errUnchanged
				}
				return envLost(t, 0, why), nil
			})
			if err != nil && err != errUnchanged {
				slog.Error("store failed start", "thread", id, "err", err)
			}
			s.broadcast(id, events)
			continue // the next look ends the watch
		}
		if err == nil {
			s.showWaiting(id, why)
		}
	}
}

// showWaiting tells viewers what a starting thread waits on: its page every
// time, for those who just came, and the lists when that changed.
func (s *Service) showWaiting(id, why string) {
	s.mu.Lock()
	changed := s.waits[id] != why
	if why != "" {
		s.waits[id] = why
	} else {
		delete(s.waits, id)
	}
	if changed {
		for w := range s.watchers[id] {
			w.dirty.wake()
		}
		for w := range s.inbox {
			if w.team || w.ids[id] {
				w.wake()
			}
		}
	}
	s.mu.Unlock()
	if changed || why != "" {
		s.broadcast(id, []*bandav1.Event{{ThreadId: id, Actor: "system", Time: timestamppb.Now(),
			Kind: &bandav1.Event_EnvWaiting{EnvWaiting: &bandav1.EnvWaiting{Reason: why}}}})
	}
}

// tooLong is why a start ended at StartDeadline, given what Kubernetes last said.
func (s *Service) tooLong(why string) string {
	return "The environment didn't start within " + strings.Replace(s.StartDeadline.String(), "m0s", "m", 1) + ": " + or(why, "its runner never connected")
}

// listed are threads as lists show them.
func (s *Service) listed(threads []store.Thread) []*bandav1.Thread {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := threadList(threads).Threads
	for i, t := range threads {
		if t.Status == thread.Starting {
			list[i].EnvWaiting = s.waits[t.ID]
		}
	}
	return list
}

// recentRaces and recentThreads are how many ListThreads returns.
const recentRaces, recentThreads = 30, 500

func (s *Service) ListThreads(ctx context.Context, req *bandav1.ListThreadsRequest) (*bandav1.ThreadList, error) {
	by := user(ctx)
	var threads []store.Thread
	var err error
	switch {
	case req.ParentId != "":
		threads, err = s.store.Children(ctx, req.ParentId, by)
	case req.Races:
		threads, err = s.store.Races(ctx, by, recentRaces)
	case req.Recent:
		threads, err = s.store.Recent(ctx, "", by, recentThreads)
	default:
		threads, err = s.store.List(ctx, or(req.OwnerId, by), by)
	}
	return &bandav1.ThreadList{Threads: s.listed(threads)}, err
}

func (s *Service) GetThread(ctx context.Context, req *bandav1.ThreadRef) (*bandav1.Thread, error) {
	t, err := s.store.GetFor(ctx, req.ThreadId, user(ctx))
	if err != nil {
		return nil, err
	}
	overlaps, err := s.overlaps(ctx, t.ID)
	if err != nil {
		return nil, err
	}
	p := s.listed([]store.Thread{t})[0]
	p.Overlaps = overlaps[t.ID]
	p.ForgeReady = p.Forge != "" && s.forgeReady(ctx, t)
	return p, nil
}

func (s *Service) GetDiff(ctx context.Context, req *bandav1.ThreadRef) (*bandav1.Diff, error) {
	diff, err := s.store.Diff(ctx, req.ThreadId)
	return &bandav1.Diff{Diff: diff}, err
}

// UpdateThread changes what the request sets, in one transaction.
func (s *Service) UpdateThread(ctx context.Context, req *bandav1.UpdateThreadRequest) (*emptypb.Empty, error) {
	by, name := user(ctx), title(req.GetTitle())
	mode, modeOK := modeFromProto[req.GetMode()]
	permissions, permissionsOK := permissionModeFromProto[req.GetPermissionMode()]
	switch {
	case req.Title != nil && name == "":
		return nil, connect.NewError(connect.CodeInvalidArgument, "a title is required")
	case req.Mode != nil && !modeOK:
		return nil, connect.NewError(connect.CodeInvalidArgument, "unknown mode")
	case req.PermissionMode != nil && !permissionsOK:
		return nil, connect.NewError(connect.CodeInvalidArgument, "unknown permission mode")
	case req.GetTeamIdentity() && !s.TeamIdentity:
		return nil, connect.NewError(connect.CodeFailedPrecondition, "this Banda has no team identity set up (docs/configuration.md)")
	}
	if p := req.GetProfile(); p != "" {
		if err := checkProfile(p); err != nil {
			return nil, err
		}
	}
	var owner string // for withdrawn requests; not looked up under the thread's lock
	if req.TeamIdentity != nil {
		owner = or(s.names(ctx)[by], by)
	}
	var settings *bandav1.AgentSettings
	t, stored, err := s.store.Update(ctx, req.ThreadId, func(tx *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
		if err := t.CheckOwner(by); err != nil {
			return nil, err
		}
		var events []*bandav1.Event
		if req.Title != nil && name != t.Title {
			t.Title = name
			events = append(events, &bandav1.Event{Actor: by, Kind: &bandav1.Event_ThreadRenamed{ThreadRenamed: &bandav1.ThreadRenamed{Title: name}}})
		}
		if req.Mode != nil && mode != t.Mode {
			t.Mode = mode
			events = append(events, &bandav1.Event{Actor: by, Kind: &bandav1.Event_ModeChanged{ModeChanged: &bandav1.ModeChanged{Mode: *req.Mode}}})
		}
		if settings = setAgent(t, req); settings != nil {
			events = append(events, &bandav1.Event{Actor: by, Kind: &bandav1.Event_AgentSettings{AgentSettings: settings}})
		}
		if req.PermissionMode != nil && permissions != t.PermissionMode {
			t.PermissionMode = permissions
			events = append(events, &bandav1.Event{Actor: by, Kind: &bandav1.Event_PermissionModeChanged{PermissionModeChanged: &bandav1.PermissionModeChanged{Mode: *req.PermissionMode}}})
		}
		if req.TeamIdentity != nil && *req.TeamIdentity != t.TeamIdentity {
			moved, err := setTeamIdentity(ctx, tx, t, *req.TeamIdentity, owner)
			if err != nil {
				return nil, err
			}
			events = append(events, moved...)
		}
		if req.Trusted != nil {
			next, _, err := thread.Apply(t.State, thread.Trust{By: by, Trusted: *req.Trusted})
			if err != nil {
				return nil, err
			}
			t.State = next
			text := "Teammates' turns need the owner's approval again."
			if *req.Trusted {
				text = "Teammates can now run the agent without the owner's approval."
			}
			events = append(events, &bandav1.Event{Actor: by, Kind: &bandav1.Event_Notice{Notice: &bandav1.Notice{Text: text}}})
		}
		return events, nil
	})
	if err != nil {
		return nil, err
	}
	s.broadcast(t.ID, stored)
	// Without a runner the next start picks both up.
	if settings != nil {
		s.sendRunner(t.ID, &bandav1.ConnectResponse{Kind: &bandav1.ConnectResponse_AgentSettings{AgentSettings: agentSettings(t)}})
	}
	if req.PermissionMode != nil {
		s.configure(t)
	}
	if req.Trusted != nil || req.TeamIdentity != nil {
		s.wakeInboxes()
	}
	// An idle environment restarts now, a working one at its turn's end if it
	// started on the subscription, else at its next start.
	if req.TeamIdentity != nil && t.Status == thread.AwaitingInput {
		ctx = context.WithoutCancel(ctx)
		if effect, err := s.apply(ctx, t.ID, thread.Suspend{}); err == nil {
			s.do(ctx, t.ID, effect)
		}
	}
	return &emptypb.Empty{}, nil
}

// setAgent sets the model, effort and profile req names and returns what
// changed, for the chat's divider: model and effort together, or nil.
func setAgent(t *store.Thread, req *bandav1.UpdateThreadRequest) *bandav1.AgentSettings {
	model, effort, profile := or(req.GetModel(), t.Model), or(req.GetEffort(), t.Effort), or(req.GetProfile(), t.Profile)
	changed := &bandav1.AgentSettings{}
	if model != t.Model || effort != t.Effort {
		changed.Model, changed.Effort = model, effort
	}
	if profile != t.Profile {
		changed.Profile = profile
	}
	if changed.Model == "" && changed.Profile == "" {
		return nil
	}
	t.Model, t.Effort, t.Profile = model, effort, profile
	return changed
}

// setTeamIdentity moves the thread between the team's Console identity and its
// owner's own login. On the team's, teammates' turns can run, as on an API key;
// leaving it withdraws them.
func setTeamIdentity(ctx context.Context, tx *store.Store, t *store.Thread, on bool, owner string) ([]*bandav1.Event, error) {
	st, err := tx.Settings(ctx, t.OwnerID, harness)
	if err != nil {
		return nil, err
	}
	t.TeamIdentity, t.APIKey = on, on || st.AuthMethod == "api_key"
	text := "This thread runs on its owner's own Claude login again."
	if on {
		text = "This thread runs on the team's Console account now: teammates can request turns."
	}
	events := []*bandav1.Event{{Actor: t.OwnerID, Kind: &bandav1.Event_Notice{Notice: &bandav1.Notice{Text: text}}}}
	withdrawn, err := withdrawTurns(ctx, tx, t, owner)
	return append(events, withdrawn...), err
}

// wakeInboxes refreshes every inbox and open thread: trust or a login
// changed, so pending permission requests became teammates' decisions or
// stopped being theirs.
func (s *Service) wakeInboxes() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for w := range s.inbox {
		w.wake()
	}
	for _, ws := range s.watchers {
		for w := range ws {
			w.dirty.wake()
		}
	}
}

func (s *Service) Interrupt(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	effect, err := s.apply(ctx, req.ThreadId, thread.Interrupt{By: user(ctx)})
	if err != nil {
		return nil, err
	}
	s.do(ctx, req.ThreadId, effect)
	return &emptypb.Empty{}, nil
}

func agentSettings(t store.Thread) *bandav1.AgentSettings {
	return &bandav1.AgentSettings{Model: t.Model, Effort: t.Effort, Profile: t.Profile}
}

// profiles are the agent's profiles. Their texts are the runner's
// (cmd/runner/profiles), which a repo may replace.
var profiles = []string{"engineer", "spec", "devops", "business"}

func checkProfile(p string) error {
	if !slices.Contains(profiles, p) {
		return connect.NewError(connect.CodeInvalidArgument, "the profile must be engineer, spec, devops or business")
	}
	return nil
}

func (s *Service) Retry(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	effect, err := s.apply(ctx, req.ThreadId, thread.Retry{By: user(ctx)})
	if err != nil {
		return nil, err
	}
	s.do(ctx, req.ThreadId, effect)
	return &emptypb.Empty{}, nil
}
