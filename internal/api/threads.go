package api

import (
	"context"
	"crypto/rand"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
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
	started, tokens := make([]store.Thread, len(tries)), make([]string, len(tries))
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
				c := change{Thread: t}
				if first != nil {
					c.emit(by, first)
					c.DeliveredSeq = c.LastSeq + 1 // the pending prompt holds it
				}
				c.restart()
				tokens[i] = c.token
				return c.events, nil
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
		wg.Go(func() { s.provision(ctx, t.ID, tokens[i]) })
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

// listed are threads as lists show them.
func (s *Service) listed(threads []store.Thread) []*bandav1.Thread {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := threadList(threads).Threads
	for i, t := range threads {
		if t.Status == thread.Starting {
			list[i].EnvWaiting = s.liveLocked(t.ID).waiting
		}
	}
	return list
}

// recentRaces is how many races ListThreads returns.
const recentRaces = 30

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
		threads, err = s.store.Recent(ctx, "", by, 0) // ponytail: all of them, for the palette to match titles; search titles here once that is thousands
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
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		if err := c.CheckOwner(by); err != nil {
			return err
		}
		if req.Title != nil && name != c.Title {
			c.Title = name
			c.emit(by, &bandav1.ThreadRenamed{Title: name})
		}
		if req.Mode != nil && mode != c.Mode {
			c.Mode = mode
			c.emit(by, &bandav1.ModeChanged{Mode: *req.Mode})
		}
		if changed := c.setAgent(req); changed != nil {
			c.emit(by, changed)
			c.tell(command(agentSettings(c.Thread))) // without a runner the next start picks them up
		}
		if req.PermissionMode != nil && permissions != c.PermissionMode {
			c.PermissionMode = permissions
			c.emit(by, &bandav1.PermissionModeChanged{Mode: *req.PermissionMode})
			c.configure()
		}
		if req.TeamIdentity != nil && *req.TeamIdentity != c.TeamIdentity {
			if err := c.setTeamIdentity(*req.TeamIdentity); err != nil {
				return err
			}
		}
		if req.Trusted != nil && *req.Trusted != c.Trusted {
			if err := c.Trust(*req.Trusted); err != nil {
				return err
			}
			text := "Teammates' turns need the owner's approval again."
			if *req.Trusted {
				text = "Teammates can now run the agent without the owner's approval."
			}
			c.emit(by, &bandav1.Notice{Text: text})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if req.Trusted != nil || req.TeamIdentity != nil {
		s.wakeInboxes()
	}
	return &emptypb.Empty{}, nil
}

// setAgent sets the model, effort and profile req names and returns what
// changed, for the chat's divider: model and effort together, or nil.
func (c *change) setAgent(req *bandav1.UpdateThreadRequest) *bandav1.AgentSettings {
	model, effort, profile := or(req.GetModel(), c.Model), or(req.GetEffort(), c.Effort), or(req.GetProfile(), c.Profile)
	changed := &bandav1.AgentSettings{}
	if model != c.Model || effort != c.Effort {
		changed.Model, changed.Effort = model, effort
	}
	if profile != c.Profile {
		changed.Profile = profile
	}
	if changed.Model == "" && changed.Profile == "" {
		return nil
	}
	c.Model, c.Effort, c.Profile = model, effort, profile
	return changed
}

// setTeamIdentity moves the thread between the team's Console identity and its
// owner's own login. On the team's, teammates' turns can run, as on an API key;
// leaving it withdraws them. An idle environment is paused for it now; a
// working one at its turn's end if it started on the subscription, else at its
// next start.
func (c *change) setTeamIdentity(on bool) error {
	st, err := c.tx.Settings(c.ctx, c.OwnerID, harness)
	if err != nil {
		return err
	}
	c.TeamIdentity, c.APIKey = on, on || st.AuthMethod == "api_key"
	text := "This thread runs on its owner's own Claude login again."
	if on {
		text = "This thread runs on the team's Console account now: teammates can request turns."
	}
	c.emit(c.OwnerID, &bandav1.Notice{Text: text})
	if c.Status == thread.AwaitingInput {
		c.Suspend()
	}
	return c.withdrawTurns()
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
	for _, l := range s.lives {
		for w := range l.watchers {
			w.dirty.wake()
		}
	}
}

func (s *Service) Interrupt(ctx context.Context, req *bandav1.ThreadRef) (*emptypb.Empty, error) {
	by := user(ctx)
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		if c.Status == thread.Working { // it stays that until the agent reports the turn as ended
			c.tell(stop)
		}
		return c.CheckOwner(by)
	})
	return &emptypb.Empty{}, err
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
