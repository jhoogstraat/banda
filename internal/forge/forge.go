// Package forge talks to the forge a thread's repository lives on (GitHub,
// GitLab; hosted or self-hosted) about its pull request (GitLab: merge
// request), with a user's token. The two implementations share Forge and the
// PullRequest message, so the API and the web client know one model.
package forge

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

const (
	GitHub = "github"
	GitLab = "gitlab"
)

// Forge is one repository on a forge, as one user (their token) sees it.
type Forge interface {
	// Find returns the number of the open pull request whose head is branch, 0 if none.
	Find(ctx context.Context, branch string) (int, error)
	Create(ctx context.Context, n New) (int, error)
	// Get fetches everything Banda shows: state, checks, reviews, comments.
	Get(ctx context.Context, number int) (*bandav1.PullRequest, error)
	// Update changes what e sets; pr is the latest snapshot.
	Update(ctx context.Context, pr *bandav1.PullRequest, e Edit) error
	Merge(ctx context.Context, number int, method string) error
	// Comment comments on the pull request, or replies in a review thread
	// (PullRequestComment.thread_id).
	Comment(ctx context.Context, number int, body, thread string) error
	// Choices lists who may be asked for a review and the repository's labels.
	Choices(ctx context.Context) (*bandav1.PullRequestChoicesResponse, error)
	// Repos lists the user's 100 most recently pushed repositories on the
	// host, or with a query the first 100 of theirs whose name matches.
	Repos(ctx context.Context, query string) ([]*bandav1.ForgeRepo, error)
	// Resolve resolves or reopens the review thread (PullRequestComment.thread_id).
	Resolve(ctx context.Context, number int, thread string, resolved bool) error
}

type New struct {
	Title, Body, Head, Base string
	Draft                   bool
}

type Edit struct {
	Title, Body *string
	Draft       *bool
	Reviewers   []string
	// Labels to add and to remove.
	AddLabels, RemoveLabels []string
}

// Repo is a repository on a known forge.
type Repo struct {
	Kind string // GitHub or GitLab
	Host string
	Path string // owner/name, or GitLab's group/subgroup/name
}

// Config says which hosts are which forge, and where their APIs are.
type Config struct {
	// Hosts maps self-hosted forges' hosts to their kind; github.com and
	// gitlab.com are known.
	Hosts map[string]string
	// TestURL replaces https://<host> for API calls (tests only): GitHub's API
	// is then at TestURL/api/v3/, GitLab's at TestURL/api/v4/.
	TestURL string
	// Refused, if set, hears of every token a forge answered 401 to: a user may
	// have revoked it.
	Refused func(token string)
}

// ParseHosts reads FORGE_HOSTS: host=github|gitlab, comma-separated.
func ParseHosts(s string) (map[string]string, error) {
	hosts := map[string]string{}
	for _, part := range strings.Split(s, ",") {
		if part = strings.TrimSpace(part); part == "" {
			continue
		}
		host, kind, ok := strings.Cut(part, "=")
		if !ok || (kind != GitHub && kind != GitLab) || host == "" {
			return nil, fmt.Errorf("%q: want host=github or host=gitlab", part)
		}
		hosts[strings.ToLower(host)] = kind
	}
	return hosts, nil
}

var scpLike = regexp.MustCompile(`^[\w.~-]+@([\w.-]+):(.+)$`)

// Repo finds the forge of a repository URL (https, http, ssh or user@host:path).
func (c Config) Repo(repoURL string) (Repo, bool) {
	var host, path string
	if m := scpLike.FindStringSubmatch(repoURL); m != nil {
		host, path = m[1], m[2]
	} else if u, err := url.Parse(repoURL); err == nil && slices.Contains([]string{"https", "http", "ssh"}, u.Scheme) {
		host, path = u.Hostname(), u.Path
		if p := u.Port(); p != "" && p != map[string]string{"https": "443", "http": "80", "ssh": "22"}[u.Scheme] {
			host += ":" + p
		}
	}
	host = strings.ToLower(host)
	kind := c.Known()[host] // with its port: another port is another server, which only FORGE_HOSTS names
	path = strings.TrimSuffix(strings.Trim(path, "/"), ".git")
	if kind == "" || strings.Count(path, "/") < 1 || (kind == GitHub && strings.Count(path, "/") != 1) {
		return Repo{}, false
	}
	return Repo{Kind: kind, Host: host, Path: path}, true
}

// Token is a user's token for a forge, and what they do about one the forge refuses.
type Token struct {
	Value string
	// Fix, e.g. "reconnect GitHub in Settings", ends the message of a refused token.
	Fix string
	// App: a user's token from the GitHub App's OAuth flow, not a secret.
	App bool
}

// Base is where a forge host's web pages are, https://<host> (TestURL in tests).
func (c Config) Base(host string) string {
	if c.TestURL != "" {
		return strings.TrimSuffix(c.TestURL, "/")
	}
	return "https://" + host
}

// NewPullURL is the forge's page to open a pull request for branch, "" if it
// isn't a known forge's repository.
func (c Config) NewPullURL(repoURL, base, branch string) string {
	r, _ := c.Repo(repoURL)
	switch r.Kind {
	case GitHub:
		return c.Base(r.Host) + "/" + r.Path + "/compare/" + base + "..." + branch + "?expand=1"
	case GitLab:
		q := url.Values{"merge_request[source_branch]": {branch}, "merge_request[target_branch]": {base}}
		return c.Base(r.Host) + "/" + r.Path + "/-/merge_requests/new?" + q.Encode()
	}
	return ""
}

// Open returns the repository's forge as the token's user.
func (c Config) Open(r Repo, token Token) Forge {
	api := newClient(r.Kind, c.Base(r.Host), token)
	if c.Refused != nil {
		api.refused = func() { c.Refused(token.Value) }
	}
	if r.Kind == GitLab {
		return &gitLab{api: api, host: r.Host, project: "/projects/" + url.PathEscape(r.Path)}
	}
	owner, name, _ := strings.Cut(r.Path, "/")
	return &gitHub{api: api, host: r.Host, owner: owner, name: name, repo: "/repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name), app: token.App}
}

// Known lists every host Banda knows the forge of.
func (c Config) Known() map[string]string {
	hosts := map[string]string{"github.com": GitHub, "gitlab.com": GitLab}
	maps.Copy(hosts, c.Hosts)
	return hosts
}

// account is a user or organization, as either forge's REST API has it.
type account struct {
	ID              int64
	Login, Username string // GitHub's, GitLab's
	Type            string // GitHub's: User or Organization
	AvatarURL       string `json:"avatar_url"`
}

// choices are a repository's members, who may be asked for a review, and its labels.
// ponytail: the first 100 of each.
func choices(ctx context.Context, api client, repo, members string) (*bandav1.PullRequestChoicesResponse, error) {
	var users []account
	var labels []struct{ Name string }
	err := together(
		func() error { return api.do(ctx, http.MethodGet, repo+members+"?per_page=100", nil, &users) },
		func() error { return api.do(ctx, http.MethodGet, repo+"/labels?per_page=100", nil, &labels) })
	if err != nil {
		return nil, err
	}
	out := &bandav1.PullRequestChoicesResponse{}
	for _, u := range users {
		out.Reviewers = append(out.Reviewers, u.Login+u.Username)
	}
	for _, l := range labels {
		out.Labels = append(out.Labels, l.Name)
	}
	return out, nil
}

// pullState is a pull request's state, by what both forges call merged and closed.
func pullState(state string, draft bool) bandav1.PullState {
	switch {
	case strings.EqualFold(state, "merged"):
		return bandav1.PullState_PULL_STATE_MERGED
	case strings.EqualFold(state, "closed"):
		return bandav1.PullState_PULL_STATE_CLOSED
	case draft:
		return bandav1.PullState_PULL_STATE_DRAFT
	}
	return bandav1.PullState_PULL_STATE_OPEN
}

// isOpen: whether it can be merged is only a question then.
func isOpen(s bandav1.PullState) bool {
	return s == bandav1.PullState_PULL_STATE_OPEN || s == bandav1.PullState_PULL_STATE_DRAFT
}

// Rollup is the state of a set of checks: failing if any fails, else pending
// if any runs, else passing if any ran.
func Rollup(checks []*bandav1.PullRequestCheck) bandav1.ChecksState {
	out := bandav1.ChecksState_CHECKS_STATE_UNSPECIFIED
	for _, c := range checks {
		switch c.State {
		case bandav1.ChecksState_CHECKS_STATE_FAILING:
			return c.State
		case bandav1.ChecksState_CHECKS_STATE_PENDING:
			out = c.State
		case bandav1.ChecksState_CHECKS_STATE_PASSING, bandav1.ChecksState_CHECKS_STATE_SKIPPED:
			if out == bandav1.ChecksState_CHECKS_STATE_UNSPECIFIED {
				out = bandav1.ChecksState_CHECKS_STATE_PASSING
			}
		}
	}
	return out
}

// reviewRollup is the review state of the reviewers: changes requested by
// anyone wins, then an approval, then a pending request, then comments.
func reviewRollup(reviewers []*bandav1.PullRequestReviewer) bandav1.ReviewState {
	rank := map[bandav1.ReviewState]int{bandav1.ReviewState_REVIEW_STATE_COMMENTED: 1, bandav1.ReviewState_REVIEW_STATE_REQUESTED: 2,
		bandav1.ReviewState_REVIEW_STATE_APPROVED: 3, bandav1.ReviewState_REVIEW_STATE_CHANGES_REQUESTED: 4}
	out := bandav1.ReviewState_REVIEW_STATE_UNSPECIFIED
	for _, r := range reviewers {
		if rank[r.State] > rank[out] {
			out = r.State
		}
	}
	return out
}
