package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/identity"
	"github.com/jhoogstraat/banda/internal/sandbox"
	"github.com/jhoogstraat/banda/internal/store"
)

// Workload identity: each running thread's pod gets short-lived tokens
// naming its owner, one per audience of the team's, which secret managers and
// clouds that trust Banda's issuer exchange for their own credentials. Tokens
// are never stored or logged.

const maxAudiences = 20

// pushIdTokens keeps thread id's tokens fresh in the pod of its runner r until
// the connection ends, and with it ctx.
func (s *Service) pushIdTokens(ctx context.Context, id, runnerToken string, r *conn) {
	for {
		files, refusal, err := s.idTokens(ctx, id, runnerToken)
		next := s.IDTokenRefresh
		switch {
		case ctx.Err() != nil || errors.Is(err, errBadToken): // it is another pod's thread now
			return
		case err != nil: // the pod keeps those it has until they run out
			slog.Error("mint identity tokens", "thread", id, "err", err)
			next = min(next, time.Minute)
		default:
			r.send(command(&bandav1.IdTokens{Files: files}))
			s.refuseIdTokens(ctx, id, refusal)
			if refusal != "" {
				next = min(next, time.Minute) // the owner may sign in again with a verified email
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-r.audiences:
		case <-time.After(next):
		}
	}
}

// idTokens mints the thread's tokens, by their file, or says why its owner
// gets none. The owner is read together with the runner token, so the pod of a
// thread that was handed over never gets one naming the new owner.
func (s *Service) idTokens(ctx context.Context, id, runnerToken string) (files map[string]string, refusal string, err error) {
	t, err := s.runnerThread(ctx, id, runnerToken)
	if err != nil {
		return nil, "", err
	}
	auds, err := s.store.Audiences(ctx)
	if err == nil && t.TeamIdentity && s.TeamIdentity {
		auds = append(auds, store.Audience{Audience: sandbox.TeamAudience})
	}
	if err != nil || len(auds) == 0 {
		return nil, "", err
	}
	email, verified, shared, err := s.store.IdentityEmail(ctx, t.OwnerID)
	if err != nil {
		return nil, "", err
	}
	if refusal := identityRefusal(email, verified, shared); refusal != "" {
		return nil, refusal, nil
	}
	c := identity.Claims{Email: email, Thread: t.ID, Repo: repoClaim(t.RepoURL), Branch: t.Branch}
	files = map[string]string{}
	for _, a := range auds {
		c.Audience, c.NoJTI = a.Audience, a.Audience == sandbox.TeamAudience
		if files[audienceFile(a.Audience)], err = s.Identity.Mint(c, time.Now()); err != nil {
			return nil, "", err
		}
	}
	return files, "", nil
}

// identityRefusal says why tokens can't name the owner's email, or "". The
// email is the subject teams write policies for, so it must be the IdP's
// verified word and name one person.
func identityRefusal(email string, verified, shared bool) string {
	switch {
	case email == "":
		return "No identity tokens: they name the thread's owner by email, and the owner signed in without one."
	case !verified:
		return "No identity tokens: the identity provider hasn't verified the email of the thread's owner, " + email + ". Verify it there and sign in again."
	case shared:
		return "No identity tokens: another Banda user signed in with the email of the thread's owner, " + email + ", so it doesn't name one person."
	}
	return ""
}

// refuseIdTokens tells the thread's chat why it gets no tokens, once per
// reason; "": it gets them.
func (s *Service) refuseIdTokens(ctx context.Context, id, why string) {
	l := s.live(id)
	s.mu.Lock()
	told := l.noTokens == why
	l.noTokens = why
	s.mu.Unlock()
	if told || why == "" {
		return
	}
	if err := s.post(ctx, id, "system", &bandav1.Notice{Text: why}); err != nil {
		slog.Error("report refused identity tokens", "thread", id, "err", err)
	}
}

func (s *Service) GetWorkloadIdentity(ctx context.Context, _ *emptypb.Empty) (*bandav1.GetWorkloadIdentityResponse, error) {
	auds, err := s.store.Audiences(ctx)
	if err != nil {
		return nil, err
	}
	urls, err := s.store.RecentRepos(ctx, 20)
	if err != nil {
		return nil, err
	}
	who, err := s.store.GitIdentity(ctx, user(ctx))
	if err != nil {
		return nil, err
	}
	res := &bandav1.GetWorkloadIdentityResponse{Issuer: s.Identity.URL, JwksUrl: s.Identity.URL + identity.JWKSPath, Email: who.SignInEmail}
	for _, a := range auds {
		res.Audiences = append(res.Audiences, &bandav1.IdTokenAudience{Audience: a.Audience, Path: path.Join(sandbox.IDTokenDir, audienceFile(a.Audience)),
			AddedAt: timestamppb.New(a.AddedAt), AddedBy: a.AddedBy})
	}
	seen := map[string]bool{}
	for _, u := range urls {
		if r := repoClaim(u); r != "" && !seen[r] {
			seen[r] = true
			res.Repos = append(res.Repos, r)
		}
	}
	return res, nil
}

func (s *Service) AddIdTokenAudience(ctx context.Context, req *bandav1.AudienceRef) (*emptypb.Empty, error) {
	aud := strings.TrimSpace(req.Audience)
	if aud == "" || len(aud) > 200 || badAudience.MatchString(aud) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "an audience is up to 200 characters without spaces, such as sts.amazonaws.com or vault")
	}
	if aud == sandbox.TeamAudience { // it would reach every thread, also those on a subscription
		return nil, connect.NewError(connect.CodeInvalidArgument, "that is the team's Console identity, which goes only to threads on it (docs/configuration.md)")
	}
	auds, err := s.store.Audiences(ctx)
	if err != nil {
		return nil, err
	}
	for _, a := range auds {
		if a.Audience == aud {
			return &emptypb.Empty{}, nil
		}
		if audienceFile(a.Audience) == audienceFile(aud) {
			return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("its token file would be %s's, %s", a.Audience, audienceFile(aud)))
		}
	}
	if len(auds) >= maxAudiences {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("at most %d audiences", maxAudiences))
	}
	if err := s.store.AddAudience(ctx, aud, user(ctx)); err != nil {
		return nil, err
	}
	slog.Info("identity token audience added", "audience", aud, "by", user(ctx))
	s.audiencesChanged()
	return &emptypb.Empty{}, nil
}

func (s *Service) RemoveIdTokenAudience(ctx context.Context, req *bandav1.AudienceRef) (*emptypb.Empty, error) {
	if err := s.store.RemoveAudience(ctx, req.Audience); err != nil {
		return nil, err
	}
	slog.Info("identity token audience removed", "audience", req.Audience, "by", user(ctx))
	s.audiencesChanged()
	return &emptypb.Empty{}, nil
}

// audiencesChanged has every connected thread get its tokens again.
func (s *Service) audiencesChanged() {
	for _, r := range s.runners() {
		r.audiences.wake()
	}
}

var (
	badAudience = regexp.MustCompile(`[\s\p{C}]`)
	notFileSafe = regexp.MustCompile(`[^A-Za-z0-9._-]`)
	scheme      = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9+.-]*://`)
)

// audienceFile is the file name of an audience's token: without a scheme,
// anything but letters, digits, '.', '_' and '-' an underscore, and never
// hidden ("." and ".." included).
func audienceFile(aud string) string {
	f := notFileSafe.ReplaceAllString(scheme.ReplaceAllString(aud, ""), "_")
	if f == "" || f[0] == '.' {
		f = "_" + f
	}
	return f
}

// repoClaim names a repository as host[:port]/path, without .git and
// without the scheme's default port: what policies bind the repo claim to.
// Empty without a repository, for a local one (file://), and for anything
// with characters other than letters, digits and "._/-" (":" only before
// the port) or with "." and ".." segments, so the claim can't pass for
// another repository or break out of the recipes it is pasted into.
func repoClaim(repo string) string {
	var host, port, p string
	if u, err := url.Parse(repo); err == nil && u.Scheme != "" {
		host, port, p = u.Hostname(), u.Port(), u.Path
		if port == defaultPorts[u.Scheme] {
			port = ""
		}
	} else if at := strings.Index(repo, "@"); at >= 0 { // user@host:path
		host, p, _ = strings.Cut(repo[at+1:], ":")
	}
	p = strings.TrimSuffix(strings.Trim(p, "/"), ".git")
	host = strings.ToLower(host)
	if port != "" {
		host += ":" + port
	}
	if !claimHost.MatchString(host) || p != "" && (!claimPath.MatchString(p) || path.Clean(p) != p) {
		return ""
	}
	if p == "" {
		return host
	}
	return host + "/" + p
}

var (
	defaultPorts = map[string]string{"https": "443", "http": "80", "ssh": "22", "git": "9418"}
	claimHost    = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]*(:[0-9]+)?$`)
	claimPath    = regexp.MustCompile(`^[A-Za-z0-9._/-]+$`)
)
