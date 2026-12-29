package api

import (
	"context"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
	"github.com/jhoogstraat/banda/internal/thread"
)

// Secret and API key values go straight to Kubernetes Secrets: they are never
// stored in Postgres, logged or returned.

const harness = "claude" // the only one so far

var (
	authToProto   = map[string]bandav1.AuthMethod{"subscription": bandav1.AuthMethod_AUTH_METHOD_SUBSCRIPTION, "api_key": bandav1.AuthMethod_AUTH_METHOD_API_KEY}
	authFromProto = map[bandav1.AuthMethod]string{bandav1.AuthMethod_AUTH_METHOD_SUBSCRIPTION: "subscription", bandav1.AuthMethod_AUTH_METHOD_API_KEY: "api_key"}
	loginToProto  = map[string]bandav1.LoginState{"unknown": bandav1.LoginState_LOGIN_STATE_UNKNOWN, "logged_in": bandav1.LoginState_LOGIN_STATE_LOGGED_IN, "logged_out": bandav1.LoginState_LOGIN_STATE_LOGGED_OUT}
	loginCommands = map[bandav1.LoginAction]string{bandav1.LoginAction_LOGIN_ACTION_LOGIN: "claude auth login", bandav1.LoginAction_LOGIN_ACTION_LOGOUT: "claude auth logout"}

	secretName = regexp.MustCompile(`^[A-Z_][A-Z0-9_]*$`)
	// Harness credentials and what the environment itself relies on.
	reserved         = []string{"OPENAI_API_KEY", "CODEX_HOME", "HOME", "PATH"}
	reservedPrefixes = []string{"ANTHROPIC_", "CLAUDE_", "BANDA_"}
	// Claude subscription OAuth tokens (access, refresh). Banda must never
	// store them; see PLAN.md, "Constraint: Claude subscriptions".
	oauthToken = regexp.MustCompile(`sk-ant-o[ar]t`)
)

func checkSecretName(name string) error {
	if !secretName.MatchString(name) {
		return connect.NewError(connect.CodeInvalidArgument, "a secret name is an environment variable name: A-Z, 0-9 and _, not starting with a digit")
	}
	if slices.Contains(reserved, name) || slices.ContainsFunc(reservedPrefixes, func(p string) bool { return strings.HasPrefix(name, p) }) {
		return connect.NewError(connect.CodeInvalidArgument, name+" is reserved")
	}
	return nil
}

func checkNotOAuth(value string) error {
	if oauthToken.MatchString(value) {
		return connect.NewError(connect.CodeInvalidArgument, "This looks like a Claude subscription token, which Banda must not store. Connect your subscription under Accounts instead, or use an API key (sk-ant-api…).")
	}
	return nil
}

func (s *Service) GetSettings(ctx context.Context, _ *emptypb.Empty) (*bandav1.GetSettingsResponse, error) {
	u := user(ctx)
	st, err := s.store.Settings(ctx, u, harness)
	if err != nil {
		return nil, err
	}
	secrets, err := s.store.Secrets(ctx, u)
	if err != nil {
		return nil, err
	}
	team, err := s.store.TeamSecrets(ctx)
	if err != nil {
		return nil, err
	}
	acc := &bandav1.HarnessAccount{Harness: harness, DisplayName: "Claude Code", AuthMethod: authToProto[st.AuthMethod],
		ApiKeySet: st.APIKeySet, LoginState: loginToProto[st.LoginState]}
	if st.LoginCheckedAt != nil {
		acc.LoginCheckedAt = timestamppb.New(*st.LoginCheckedAt)
	}
	d, err := s.store.Defaults(ctx, u)
	if err != nil {
		return nil, err
	}
	git, err := s.store.GitIdentity(ctx, u)
	if err != nil {
		return nil, err
	}
	res := &bandav1.GetSettingsResponse{Accounts: []*bandav1.HarnessAccount{acc},
		GitIdentity:    &bandav1.GitIdentity{Name: git.Name, Email: git.Email, SignInName: git.SignInName, SignInEmail: git.SignInEmail},
		ThreadDefaults: &bandav1.ThreadDefaults{Profile: d.Profile, Model: d.Model, Effort: d.Effort, PermissionMode: permissionModeToProto[d.PermissionMode]}}
	for _, sec := range secrets {
		res.Secrets = append(res.Secrets, &bandav1.SecretInfo{Name: sec.Name, UpdatedAt: timestamppb.New(sec.UpdatedAt)})
	}
	for _, sec := range team {
		res.TeamSecrets = append(res.TeamSecrets, &bandav1.SecretInfo{Name: sec.Name, UpdatedAt: timestamppb.New(sec.UpdatedAt), UpdatedBy: sec.UpdatedBy})
	}
	return res, nil
}

func (s *Service) SetAuthMethod(ctx context.Context, req *bandav1.SetAuthMethodRequest) (*emptypb.Empty, error) {
	method, ok := authFromProto[req.AuthMethod]
	if req.Harness != harness || !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, "unknown harness or auth method")
	}
	u, key := user(ctx), strings.TrimSpace(req.ApiKey)
	st, err := s.store.Settings(ctx, u, harness)
	if err != nil {
		return nil, err
	}
	if err := checkNotOAuth(key); err != nil {
		return nil, err
	}
	if method == "api_key" && key == "" && !st.APIKeySet {
		return nil, connect.NewError(connect.CodeInvalidArgument, "an API key is required")
	}
	if key != "" {
		if err := s.sandboxes.PutSecret(ctx, sandbox.AuthSecret(u), "user-secret", map[string][]byte{"ANTHROPIC_API_KEY": []byte(key)}); err != nil {
			return nil, err
		}
	}
	if err := s.store.SetAuthMethod(ctx, u, harness, method, key != ""); err != nil {
		return nil, err
	}
	threads, err := s.store.List(ctx, u, u)
	if err != nil {
		return nil, err
	}
	if method == "api_key" { // environments started on the subscription restart on the key
		for _, t := range threads {
			if !t.EnvAPIKey && t.Status == thread.AwaitingInput { // a working one at its turn's end
				go s.restartOnKey(context.WithoutCancel(ctx), t.ID)
			}
		}
		s.wakeInboxes()
		return &emptypb.Empty{}, nil
	}
	name := or(s.names(ctx)[u], u)
	for _, t := range threads {
		if t.APIKey || t.Requests == 0 && !t.Trusted { // on the team's identity still
			continue
		}
		_, stored, err := s.store.Update(ctx, t.ID, func(tx *store.Store, t *store.Thread) ([]*bandav1.Event, error) {
			return withdrawTurns(ctx, tx, t, name)
		})
		if err != nil {
			return nil, err
		}
		s.broadcast(t.ID, stored)
	}
	s.wakeInboxes()
	return &emptypb.Empty{}, nil
}

// SetSecret stores the name first: environments started meanwhile must know to redact it.
func (s *Service) SetSecret(ctx context.Context, req *bandav1.SetSecretRequest) (*emptypb.Empty, error) {
	if err := checkSecretName(req.Name); err != nil {
		return nil, err
	}
	if err := checkNotOAuth(req.Value); err != nil {
		return nil, err
	}
	u, value := user(ctx), []byte(req.Value)
	if req.Team {
		if err := s.store.PutTeamSecret(ctx, req.Name, u); err != nil {
			return nil, err
		}
		defer s.tokensChanged("")
		return &emptypb.Empty{}, s.sandboxes.PutSecret(ctx, sandbox.TeamSecret, "team-secret", map[string][]byte{req.Name: value})
	}
	if err := s.store.PutSecret(ctx, u, req.Name); err != nil {
		return nil, err
	}
	defer s.tokensChanged(u)
	return &emptypb.Empty{}, s.sandboxes.PutSecret(ctx, sandbox.EnvSecret(u), "user-secret", map[string][]byte{req.Name: value})
}

// DeleteSecret removes the value first, so environments keep redacting it until it is gone.
func (s *Service) DeleteSecret(ctx context.Context, req *bandav1.DeleteSecretRequest) (*emptypb.Empty, error) {
	if !secretName.MatchString(req.Name) { // reserved names are fine: none exist
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid secret name")
	}
	u := user(ctx)
	if req.Team {
		defer s.tokensChanged("")
		if err := s.sandboxes.PutSecret(ctx, sandbox.TeamSecret, "team-secret", map[string][]byte{req.Name: nil}); err != nil {
			return nil, err
		}
		return &emptypb.Empty{}, s.store.DeleteTeamSecret(ctx, req.Name)
	}
	defer s.tokensChanged(u)
	if err := s.sandboxes.PutSecret(ctx, sandbox.EnvSecret(u), "user-secret", map[string][]byte{req.Name: nil}); err != nil {
		return nil, err
	}
	return &emptypb.Empty{}, s.store.DeleteSecret(ctx, u, req.Name)
}

// What git refuses in a name or email, and line breaks.
var badIdentity = regexp.MustCompile(`[<>\n\r]`)

func (s *Service) UpdateMe(ctx context.Context, req *bandav1.UpdateMeRequest) (*emptypb.Empty, error) {
	d, git := req.ThreadDefaults, req.GitIdentity
	mode, err := newPermissionMode(d.GetPermissionMode())
	if err != nil {
		return nil, err
	}
	if d != nil {
		if err := checkProfile(d.Profile); err != nil {
			return nil, err
		}
		if len(d.Model) > 100 || len(d.Effort) > 100 {
			return nil, connect.NewError(connect.CodeInvalidArgument, "the model or effort is too long")
		}
	}
	name, email := strings.TrimSpace(git.GetName()), strings.TrimSpace(git.GetEmail())
	if badIdentity.MatchString(name+email) || len(name) > 200 || len(email) > 200 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "a name or email can't contain <, > or line breaks")
	}
	if email != "" && !strings.Contains(email, "@") {
		return nil, connect.NewError(connect.CodeInvalidArgument, "that isn't an email address")
	}
	if d != nil {
		if err := s.store.SetDefaults(ctx, user(ctx), store.Defaults{Profile: d.Profile, Model: d.Model, Effort: d.Effort, PermissionMode: mode}); err != nil {
			return nil, err
		}
	}
	if git != nil {
		err = s.store.SetGitIdentity(ctx, user(ctx), name, email)
	}
	return &emptypb.Empty{}, err
}

// loginKey is how a user's login runner is keyed in runners and terminals,
// next to thread ids (which never contain a colon).
func loginKey(userID string) string { return sandbox.LoginPrefix + userID }

// startLogin starts or resumes the user's login environment.
func (s *Service) startLogin(ctx context.Context, u string) error {
	s.mu.Lock()
	_, up := s.runners[loginKey(u)]
	s.mu.Unlock()
	if up {
		return nil
	}
	// Suspended, never started, or stuck: a fresh pod.
	return s.sandboxes.EnsureLogin(ctx, u, func() (string, error) { return s.store.NewLoginToken(ctx, u) })
}

func (s *Service) loginUsed(userID string) {
	s.mu.Lock()
	s.loginLastUsed[userID] = time.Now()
	s.mu.Unlock()
}

// suspendIdleLogins suspends login environments that have had no terminal
// for LoginIdle. After an API restart every connected one counts as idle.
func (s *Service) suspendIdleLogins(ctx context.Context) {
	var idle []string
	s.mu.Lock()
	for key := range s.runners {
		if u, ok := strings.CutPrefix(key, sandbox.LoginPrefix); ok && s.terminals[key] == nil && time.Since(s.loginLastUsed[u]) > s.LoginIdle {
			idle = append(idle, u)
		}
	}
	s.mu.Unlock()
	for _, u := range idle {
		if err := s.sandboxes.Suspend(ctx, loginKey(u)); err != nil {
			slog.Error("suspend login environment", "user", u, "err", err)
		}
	}
}
