// Package api implements the ThreadService, UserService and SettingsService
// for the web client and the RunnerService the sandbox runners dial into.
package api

import (
	"crypto/rand"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/identity"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

type Service struct {
	store     *store.Store
	sandboxes *sandbox.Client
	// TeamIdentity: threads can run on the team's Console identity.
	TeamIdentity bool
	// DeleteSettledAfter is how long after the owner settles a thread its
	// pushed environment is kept.
	DeleteSettledAfter time.Duration
	// DeleteIdleAfter is how long a suspended environment with all its work
	// on origin is kept without activity, settled or not; zero keeps it.
	DeleteIdleAfter time.Duration
	// LoginIdle is how long a login environment runs without a terminal.
	LoginIdle time.Duration
	// MaxSubthreadDepth is how deep agents may nest sub-threads, and
	// MaxAgentThreads how many sub-threads started by agents may run per owner.
	MaxSubthreadDepth, MaxAgentThreads int
	// OverlapWindow is how recently two threads must have changed for their
	// shared files to count as an overlap; zero turns overlaps off.
	OverlapWindow time.Duration
	// SuspendPause holds every suspend between the thread's status and its
	// environment, so tests can race it. Zero outside tests.
	SuspendPause time.Duration
	// StartPoll is how often a starting environment's pod is looked at (watchStart).
	StartPoll time.Duration
	// StartDeadline is how long an environment may take until its runner
	// connects; then the start ends as errored (watchStart, waitRunner).
	StartDeadline time.Duration
	// WatchBuffer is how many events a WatchThread stream may lag behind
	// before it catches up from the store.
	WatchBuffer int
	// Keepalive is how long a server stream may be quiet before it sends an
	// empty message, which clients skip (access.go): ingress controllers cut streams quiet for longer than their read
	// timeout (60 s for ingress-nginx).
	Keepalive time.Duration
	// Identity signs thread pods' workload identity tokens (identity.go),
	// which get new ones every IDTokenRefresh.
	Identity       *identity.Issuer
	IDTokenRefresh time.Duration
	// InboxDelay and TeamDelay coalesce a burst of changes (an agent at work)
	// into one message of a sidebar's and of the board's list.
	InboxDelay, TeamDelay time.Duration
	// WebPush sends web push (push.go); nil: off. ExpoPush pushes to the phone
	// app through Expo (expopush.go).
	WebPush  *VAPID
	ExpoPush bool
	// AppRedirects are the addresses the phone app may sign in at besides the
	// ones appRedirect allows (APP_REDIRECTS).
	AppRedirects []string
	apps         appSessions

	// since is when this API started: environments started later run its sandbox image.
	since time.Time

	mu sync.Mutex
	// lives holds what runs, by thread id, or loginKey for login environments.
	lives map[string]*live
	lists map[*list]struct{}
	met   map[string]bool // who opened a list since the start: a newcomer is news to everyone
	// pushWatchers: the users whose inbox push.go watches; active: which of
	// their tabs are in use, on which path (ReportActive).
	pushWatchers map[string]bool
	active       map[string]map[string]activity

	tokens forgeTokens
	// handedOut: the git credentials each thread's runner got, redacted from what it sends (redact.go).
	handedOut handedOut
	forges    *forges
	// PublicURL is the origin browsers use; the GitHub App's flows return there.
	PublicURL string
	// Browser authenticates browsers' requests: DevAuth, or OIDC's Session.
	Browser BrowserAuth

	// Preview configures the preview origin (preview.go). Set before serving.
	Preview      PreviewConfig
	previewKey   signer
	previewProxy *http.Transport
}

func New(st *store.Store, sb *sandbox.Client) *Service {
	s := &Service{
		store:        st,
		since:        time.Now(),
		sandboxes:    sb,
		lives:        map[string]*live{},
		lists:        map[*list]struct{}{},
		met:          map[string]bool{},
		pushWatchers: map[string]bool{},
		active:       map[string]map[string]activity{},
		apps:         appSessions{codes: map[string]appCode{}, streams: map[*appStream]struct{}{}},
		tokens:       forgeTokens{m: map[string]cachedToken{}, backoff: map[string]time.Time{}},
		forges:       newForges(sb),

		DeleteSettledAfter: 7 * 24 * time.Hour,
		DeleteIdleAfter:    30 * 24 * time.Hour,
		LoginIdle:          10 * time.Minute,
		MaxSubthreadDepth:  3,
		MaxAgentThreads:    8,
		OverlapWindow:      7 * 24 * time.Hour,
		WatchBuffer:        256,
		Keepalive:          25 * time.Second,
		IDTokenRefresh:     5 * time.Minute,
		InboxDelay:         250 * time.Millisecond,
		TeamDelay:          250 * time.Millisecond,
		StartPoll:          2 * time.Second,
		StartDeadline:      10 * time.Minute,
		previewKey:         signer(rand.Text()),
	}
	s.previewProxy = &http.Transport{DialContext: s.dialPreview, MaxIdleConnsPerHost: 8, IdleConnTimeout: time.Minute, DisableCompression: true}
	return s
}

var (
	statusToProto = map[thread.Status]bandav1.Status{
		thread.Starting:      bandav1.Status_STATUS_STARTING,
		thread.Working:       bandav1.Status_STATUS_WORKING,
		thread.AwaitingInput: bandav1.Status_STATUS_AWAITING_INPUT,
		thread.Errored:       bandav1.Status_STATUS_ERRORED,
		thread.Suspended:     bandav1.Status_STATUS_SUSPENDED,
	}
	modeToProto   = map[thread.Mode]bandav1.Mode{thread.AgentMode: bandav1.Mode_MODE_AGENT, thread.ChatMode: bandav1.Mode_MODE_CHAT}
	modeFromProto = map[bandav1.Mode]thread.Mode{bandav1.Mode_MODE_AGENT: thread.AgentMode, bandav1.Mode_MODE_CHAT: thread.ChatMode}
)

func toProto(t store.Thread) *bandav1.Thread {
	p := &bandav1.Thread{
		Id:          t.ID,
		OwnerId:     t.OwnerID,
		Title:       t.Title,
		RepoUrl:     t.RepoURL,
		Branch:      t.Branch,
		Model:       t.Model,
		Effort:      t.Effort,
		Profile:     t.Profile,
		Status:      statusToProto[t.Status],
		Mode:        modeToProto[t.Mode],
		Additions:   int32(t.Additions),
		Deletions:   int32(t.Deletions),
		CreatedAt:   timestamppb.New(t.CreatedAt),
		UpdatedAt:   timestamppb.New(t.UpdatedAt),
		BaseBranch:  t.BaseBranch,
		Settled:     t.Settled,
		Unread:      t.Unread,
		Mentioned:   t.Mentioned,
		ParentId:    t.ParentID,
		ParentTitle: t.ParentTitle,

		TurnRequests:       int32(t.Requests),
		Trusted:            t.Trusted,
		TeammateTurns:      t.APIKey,
		TeamIdentity:       t.TeamIdentity,
		AutoPush:           bandav1.AutoPushState(bandav1.AutoPushState_value[t.AutoPush]),
		EnvironmentDeleted: t.EnvDeleteAt != nil && !t.EnvDeleteAt.After(time.Now()),
		Activity:           t.Activity,
		PermissionMode:     permissionModeToProto[t.PermissionMode],
		PermissionPending:  len(t.Permissions) > 0,
		PermissionIds:      slices.Sorted(maps.Keys(t.Permissions)),
		AllowedTools:       t.AllowedTools,
		RaceId:             t.RaceID,
		PullRequestUrl:     pullRequestURL(t),
		HandoffTo:          t.HandoffTo,
		PullRequest:        t.PullRequest,
	}
	for _, id := range p.PermissionIds {
		p.PermissionTools = append(p.PermissionTools, t.Permissions[id])
	}
	if r, ok := Forges.Repo(t.RepoURL); ok {
		p.Forge = r.Kind
	}
	if t.ForkedFrom != "" {
		p.ForkedFrom = &bandav1.ForkOrigin{ThreadId: t.ForkedFrom, Turn: int32(t.ForkTurn), Title: t.ForkTitle}
	}
	if t.SnoozedUntil != nil {
		p.SnoozedUntil = timestamppb.New(*t.SnoozedUntil)
	}
	return p
}

// pullRequestURL opens a pull request (GitLab: merge request) for the
// thread's branch on the forge, once all its work is pushed.
func pullRequestURL(t store.Thread) string {
	if t.AutoPush != bandav1.AutoPushState_AUTO_PUSH_STATE_PUSHED.String() {
		return ""
	}
	return Forges.NewPullURL(t.RepoURL, t.BaseBranch, t.Branch)
}

// title is a thread's title from its first prompt.
func title(prompt string) string { return firstLine(prompt, 60) }

// firstLine is the first line of s, cut to n runes.
func firstLine(s string, n int) string {
	line, _, _ := strings.Cut(strings.TrimSpace(s), "\n")
	if r := []rune(line); len(r) > n {
		return string(r[:n]) + "…"
	}
	return line
}
