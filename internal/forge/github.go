package forge

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

type gitHub struct {
	api               client
	host, owner, name string
	repo              string // the repository's path in the REST API
	app               bool   // the token is from the GitHub App's OAuth flow
}

type account struct {
	Login, Type string
}

func (g *gitHub) Find(ctx context.Context, branch string) (int, error) {
	var pulls []struct{ Number int }
	err := g.api.do(ctx, http.MethodGet, g.repo+"/pulls?"+url.Values{"state": {"open"}, "head": {g.owner + ":" + branch}}.Encode(), nil, &pulls)
	if err != nil || len(pulls) == 0 {
		return 0, err
	}
	return pulls[0].Number, nil
}

func (g *gitHub) Create(ctx context.Context, n New) (int, error) {
	var pull struct{ Number int }
	err := g.api.do(ctx, http.MethodPost, g.repo+"/pulls",
		map[string]any{"title": n.Title, "body": n.Body, "head": n.Head, "base": n.Base, "draft": n.Draft}, &pull)
	return pull.Number, err
}

// pullQuery is all Banda shows of a pull request, in one request (GitHub
// counts it as one of the user's 5,000 an hour).
// ponytail: the first 100 of each list; a longer conversation shows its start.
const pullQuery = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {
	mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
	pullRequest(number: $number) {
		id url title body state isDraft mergeStateStatus author { ...who } headRefName baseRefName
		additions deletions changedFiles createdAt mergedAt mergedBy { ...who }
		labels(first: 100) { nodes { name } }
		reviewRequests(first: 100) { nodes { requestedReviewer { ... on Actor { ...who } } } }
		reviews(first: 100) { nodes { id author { ...who } state body submittedAt url } }
		comments(first: 100) { nodes { id author { ...who } body createdAt url } }
		reviewThreads(first: 100) { nodes { id isResolved path line
			comments(first: 100) { nodes { id author { ...who } state body createdAt url diffHunk } } } }
		commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
			... on CheckRun { name status conclusion detailsUrl startedAt completedAt checkSuite { workflowRun { event workflow { name } } } }
			... on StatusContext { context state targetUrl createdAt } } } } } } }
	} } }
	fragment who on Actor { __typename login }`

type (
	nodes[T any] struct{ Nodes []T }
	actor        struct {
		Typename string `json:"__typename"`
		Login    string
	}
	pullComment struct {
		ID, State, Body, URL, DiffHunk string
		Author                         actor
		CreatedAt, SubmittedAt         *time.Time
	}
	pullCheck struct {
		// A check run.
		Name, Status, Conclusion, DetailsURL string
		StartedAt, CompletedAt               *time.Time
		CheckSuite                           struct {
			WorkflowRun struct {
				Event    string
				Workflow struct{ Name string }
			}
		}
		// A commit status.
		Context, State, TargetURL string
		CreatedAt                 *time.Time
	}
	pull struct {
		ID, URL, Title, Body, State, MergeStateStatus string
		HeadRefName, BaseRefName                      string
		IsDraft                                       bool
		Author, MergedBy                              actor
		Additions, Deletions, ChangedFiles            int32
		CreatedAt, MergedAt                           *time.Time
		Labels                                        nodes[struct{ Name string }]
		ReviewRequests                                nodes[struct{ RequestedReviewer actor }]
		Reviews, Comments                             nodes[pullComment]
		ReviewThreads                                 nodes[struct {
			ID, Path   string
			Line       int32
			IsResolved bool
			Comments   nodes[pullComment]
		}]
		Commits nodes[struct {
			Commit struct {
				StatusCheckRollup struct{ Contexts nodes[pullCheck] }
			}
		}]
	}
)

// name is the login as github.com's pages and its REST API write it.
func (a actor) name() string {
	if a.Typename == "Bot" {
		return a.Login + "[bot]"
	}
	return a.Login
}

func (g *gitHub) Get(ctx context.Context, number int) (*bandav1.PullRequest, error) {
	var data struct {
		Repository struct {
			MergeCommitAllowed, SquashMergeAllowed, RebaseMergeAllowed bool
			PullRequest                                                pull
		}
	}
	if err := g.graphQL(ctx, pullQuery, map[string]any{"owner": g.owner, "name": g.name, "number": number}, &data); err != nil {
		return nil, err
	}
	p := data.Repository.PullRequest
	out := &bandav1.PullRequest{
		Summary: &bandav1.PullRequestSummary{Forge: GitHub, Number: int32(number), Url: p.URL, Title: p.Title, State: bandav1.PullState_PULL_STATE_OPEN},
		Body:    p.Body, Author: p.Author.name(), HeadBranch: p.HeadRefName, BaseBranch: p.BaseRefName, NodeId: p.ID,
		Additions: p.Additions, Deletions: p.Deletions, ChangedFiles: p.ChangedFiles,
		CreatedAt: stamp(p.CreatedAt), MergedAt: stamp(p.MergedAt), MergedBy: p.MergedBy.name(),
	}
	s := out.Summary
	switch {
	case p.State == "MERGED":
		s.State = bandav1.PullState_PULL_STATE_MERGED
	case p.State == "CLOSED":
		s.State = bandav1.PullState_PULL_STATE_CLOSED
	case p.IsDraft:
		s.State = bandav1.PullState_PULL_STATE_DRAFT
	}
	for _, l := range p.Labels.Nodes {
		out.Labels = append(out.Labels, l.Name)
	}
	if s.State == bandav1.PullState_PULL_STATE_OPEN || s.State == bandav1.PullState_PULL_STATE_DRAFT {
		switch p.MergeStateStatus {
		case "DIRTY":
			s.Mergeable = bandav1.Mergeable_MERGEABLE_CONFLICTS
		case "CLEAN", "UNSTABLE", "HAS_HOOKS":
			s.Mergeable = bandav1.Mergeable_MERGEABLE_CLEAN
		case "BLOCKED":
			s.Mergeable, out.MergeDetail = bandav1.Mergeable_MERGEABLE_BLOCKED, "Blocked by the branch's rules (required checks or reviews)"
		case "BEHIND":
			s.Mergeable, out.MergeDetail = bandav1.Mergeable_MERGEABLE_BLOCKED, "Behind "+out.BaseBranch+": the branch must be updated first"
		case "DRAFT":
			s.Mergeable, out.MergeDetail = bandav1.Mergeable_MERGEABLE_BLOCKED, "A draft: mark it ready for review first"
		}
	}
	for _, m := range []struct {
		name    string
		allowed bool
	}{{"squash", data.Repository.SquashMergeAllowed}, {"merge", data.Repository.MergeCommitAllowed}, {"rebase", data.Repository.RebaseMergeAllowed}} {
		if m.allowed {
			out.MergeMethods = append(out.MergeMethods, m.name)
		}
	}
	if len(p.Commits.Nodes) > 0 {
		out.Checks = checks(p.Commits.Nodes[0].Commit.StatusCheckRollup.Contexts.Nodes)
	}
	s.Checks = Rollup(out.Checks)
	out.Reviewers = reviewers(p)
	s.Review = reviewRollup(out.Reviewers)
	out.Comments = conversation(p)
	return out, nil
}

// checks are the head's check runs and commit statuses, each the latest of
// its name: GitHub keeps the runs a re-run replaced.
func checks(all []pullCheck) []*bandav1.PullRequestCheck {
	latest := map[string]int{} // index in out
	var out []*bandav1.PullRequestCheck
	for _, r := range all {
		run := r.CheckSuite.WorkflowRun
		key := strings.Join([]string{r.Context, r.Name, run.Workflow.Name, run.Event}, "\n")
		c := &bandav1.PullRequestCheck{Name: r.Name, Status: strings.ToLower(cmp.Or(r.Conclusion, r.Status)), Url: r.DetailsURL,
			StartedAt: stamp(r.StartedAt), CompletedAt: stamp(r.CompletedAt)}
		if r.Context != "" {
			c = &bandav1.PullRequestCheck{Name: r.Context, Status: strings.ToLower(r.State), Url: r.TargetURL, StartedAt: stamp(r.CreatedAt)}
		}
		switch cmp.Or(r.Conclusion, r.State) {
		case "SUCCESS":
			c.State = bandav1.ChecksState_CHECKS_STATE_PASSING
		case "FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE":
			c.State = bandav1.ChecksState_CHECKS_STATE_FAILING
		case "", "PENDING", "EXPECTED":
			c.State = bandav1.ChecksState_CHECKS_STATE_PENDING
		default: // cancelled, skipped, neutral, stale
			c.State = bandav1.ChecksState_CHECKS_STATE_SKIPPED
		}
		if i, again := latest[key]; !again {
			latest[key] = len(out)
			out = append(out, c)
		} else if c.StartedAt.AsTime().After(out[i].StartedAt.AsTime()) {
			out[i] = c
		}
	}
	return out
}

var reviewStates = map[string]bandav1.ReviewState{"APPROVED": bandav1.ReviewState_REVIEW_STATE_APPROVED,
	"CHANGES_REQUESTED": bandav1.ReviewState_REVIEW_STATE_CHANGES_REQUESTED, "COMMENTED": bandav1.ReviewState_REVIEW_STATE_COMMENTED,
	"DISMISSED": bandav1.ReviewState_REVIEW_STATE_COMMENTED} // PENDING, a draft only its author sees, is left out

// reviewers are who reviewed and who is asked to. A reviewer's verdict is
// their latest approval or change request: comments don't replace it.
func reviewers(p pull) []*bandav1.PullRequestReviewer {
	var out []*bandav1.PullRequestReviewer
	of := func(login string) *bandav1.PullRequestReviewer {
		if i := slices.IndexFunc(out, func(r *bandav1.PullRequestReviewer) bool { return r.Login == login }); i >= 0 {
			return out[i]
		}
		out = append(out, &bandav1.PullRequestReviewer{Login: login})
		return out[len(out)-1]
	}
	for _, r := range p.Reviews.Nodes {
		state := reviewStates[r.State]
		if state == bandav1.ReviewState_REVIEW_STATE_UNSPECIFIED {
			continue
		}
		if who := of(r.Author.name()); r.State != "COMMENTED" || who.State == bandav1.ReviewState_REVIEW_STATE_UNSPECIFIED {
			who.State = state
		}
	}
	for _, r := range p.ReviewRequests.Nodes { // asked again after reviewing: requested again
		if login := r.RequestedReviewer.name(); login != "" { // a team has none
			of(login).State = bandav1.ReviewState_REVIEW_STATE_REQUESTED
		}
	}
	return out
}

// conversation is the comments, the reviews that say something and the
// comments on lines, oldest first.
func conversation(p pull) []*bandav1.PullRequestComment {
	var out []*bandav1.PullRequestComment
	add := func(c pullComment) *bandav1.PullRequestComment {
		out = append(out, &bandav1.PullRequestComment{Id: c.ID, Author: c.Author.name(), Body: c.Body, Url: c.URL, DiffHunk: c.DiffHunk,
			CreatedAt: stamp(cmp.Or(c.CreatedAt, c.SubmittedAt))})
		return out[len(out)-1]
	}
	for _, r := range p.Reviews.Nodes {
		state := reviewStates[r.State]
		if state != bandav1.ReviewState_REVIEW_STATE_UNSPECIFIED && (r.Body != "" || state != bandav1.ReviewState_REVIEW_STATE_COMMENTED) {
			add(r).Review = state
		}
	}
	for _, c := range p.Comments.Nodes {
		add(c)
	}
	for _, t := range p.ReviewThreads.Nodes {
		first := ""
		for _, c := range t.Comments.Nodes {
			if c.State == "PENDING" { // of a review the owner hasn't submitted: theirs alone
				continue
			}
			line := add(c)
			line.Path, line.Line, line.ReplyTo, line.ThreadId = t.Path, t.Line, first, t.ID
			if first == "" {
				first, line.Resolved = c.ID, t.IsResolved
			}
		}
	}
	slices.SortStableFunc(out, func(a, b *bandav1.PullRequestComment) int { return a.CreatedAt.AsTime().Compare(b.CreatedAt.AsTime()) })
	return out
}

func (g *gitHub) Update(ctx context.Context, pr *bandav1.PullRequest, e Edit) error {
	issue := fmt.Sprintf("%s/issues/%d", g.repo, pr.Summary.Number)
	pull := fmt.Sprintf("%s/pulls/%d", g.repo, pr.Summary.Number)
	if e.Title != nil || e.Body != nil {
		edit := map[string]*string{}
		if e.Title != nil {
			edit["title"] = e.Title
		}
		if e.Body != nil {
			edit["body"] = e.Body
		}
		if err := g.api.do(ctx, http.MethodPatch, pull, edit, nil); err != nil {
			return err
		}
	}
	if e.Draft != nil && *e.Draft != (pr.Summary.State == bandav1.PullState_PULL_STATE_DRAFT) {
		mutation := "mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { clientMutationId } }"
		if *e.Draft {
			mutation = "mutation($id: ID!) { convertPullRequestToDraft(input: {pullRequestId: $id}) { clientMutationId } }"
		}
		if err := g.graphQL(ctx, mutation, map[string]any{"id": pr.NodeId}, nil); err != nil {
			return err
		}
	}
	if len(e.Reviewers) > 0 {
		if err := g.api.do(ctx, http.MethodPost, pull+"/requested_reviewers", map[string]any{"reviewers": e.Reviewers}, nil); err != nil {
			return err
		}
	}
	if len(e.AddLabels) > 0 {
		if err := g.api.do(ctx, http.MethodPost, issue+"/labels", map[string]any{"labels": e.AddLabels}, nil); err != nil {
			return err
		}
	}
	for _, l := range e.RemoveLabels {
		if err := g.api.do(ctx, http.MethodDelete, issue+"/labels/"+url.PathEscape(l), nil, nil); err != nil {
			return err
		}
	}
	return nil
}

func (g *gitHub) Merge(ctx context.Context, number int, method string) error {
	return g.api.do(ctx, http.MethodPut, fmt.Sprintf("%s/pulls/%d/merge", g.repo, number), map[string]string{"merge_method": method}, nil)
}

func (g *gitHub) Comment(ctx context.Context, number int, body, thread string) error {
	if thread == "" {
		return g.api.do(ctx, http.MethodPost, fmt.Sprintf("%s/issues/%d/comments", g.repo, number), map[string]string{"body": body}, nil)
	}
	return g.graphQL(ctx, `mutation($id: ID!, $body: String!) {
		addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $id, body: $body}) { clientMutationId } }`,
		map[string]any{"id": thread, "body": body}, nil)
}

func (g *gitHub) Resolve(ctx context.Context, _ int, thread string, resolved bool) error {
	mutation := "mutation($id: ID!) { unresolveReviewThread(input: {threadId: $id}) { clientMutationId } }"
	if resolved {
		mutation = "mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { clientMutationId } }"
	}
	return g.graphQL(ctx, mutation, map[string]any{"id": thread}, nil)
}

// ponytail: the first 100 collaborators and labels.
func (g *gitHub) Choices(ctx context.Context) (*bandav1.PullRequestChoicesResponse, error) {
	var users []account
	var labels []struct{ Name string }
	err := together(
		func() error { return g.api.do(ctx, http.MethodGet, g.repo+"/collaborators?per_page=100", nil, &users) },
		func() error { return g.api.do(ctx, http.MethodGet, g.repo+"/labels?per_page=100", nil, &labels) })
	if err != nil {
		return nil, err
	}
	out := &bandav1.PullRequestChoicesResponse{}
	for _, u := range users {
		out.Reviewers = append(out.Reviewers, u.Login)
	}
	for _, l := range labels {
		out.Labels = append(out.Labels, l.Name)
	}
	return out, nil
}

type gitHubRepo struct {
	FullName    string `json:"full_name"`
	Description string
	Owner       account
}

func (g *gitHub) Repos(ctx context.Context, query string) ([]*bandav1.ForgeRepo, error) {
	list := g.userRepos
	if g.app {
		list = g.appRepos
	}
	repos, err := list(ctx, query)
	if err != nil {
		return nil, err
	}
	var out []*bandav1.ForgeRepo
	for _, r := range repos {
		out = append(out, &bandav1.ForgeRepo{Url: "https://" + g.host + "/" + r.FullName + ".git", Name: r.FullName, Description: r.Description, Forge: GitHub})
	}
	return out, nil
}

// appRepos are the repositories the user reaches through the app: those of
// its installations they can see, filtered by name.
// ponytail: the first 100 installations and 100 repositories of each.
func (g *gitHub) appRepos(ctx context.Context, query string) ([]gitHubRepo, error) {
	var in struct{ Installations []struct{ ID int64 } }
	if err := g.api.do(ctx, http.MethodGet, "/user/installations?per_page=100", nil, &in); err != nil {
		return nil, err
	}
	found := make([]struct{ Repositories []gitHubRepo }, len(in.Installations))
	var calls []func() error
	for i, inst := range in.Installations {
		calls = append(calls, func() error {
			return g.api.do(ctx, http.MethodGet, fmt.Sprintf("/user/installations/%d/repositories?per_page=100", inst.ID), nil, &found[i])
		})
	}
	if err := together(calls...); err != nil {
		return nil, err
	}
	var out []gitHubRepo
	for _, f := range found {
		out = append(out, f.Repositories...)
	}
	return slices.DeleteFunc(out, func(r gitHubRepo) bool {
		return !strings.Contains(strings.ToLower(r.FullName), strings.ToLower(query))
	}), nil
}

// userRepos lists the user's most recently pushed repositories, or searches
// theirs and those of the owners among the 100 most recently pushed by name.
// ponytail: owners not among those 100 aren't searched; listing the user's
// organizations would need read:org.
func (g *gitHub) userRepos(ctx context.Context, query string) ([]gitHubRepo, error) {
	var recent []gitHubRepo
	if err := g.api.do(ctx, http.MethodGet, "/user/repos?sort=pushed&per_page=100", nil, &recent); err != nil || query == "" {
		return recent, err
	}
	var me account
	if err := g.api.do(ctx, http.MethodGet, "/user", nil, &me); err != nil {
		return nil, err
	}
	owners := []string{me.Login}
	for _, r := range recent {
		if !slices.Contains(owners, r.Owner.Login) {
			owners = append(owners, r.Owner.Login)
		}
	}
	q := query + " in:name fork:true"
	for _, o := range owners {
		if len(q)+len(o)+6 > 256 { // GitHub's limit for a query
			break
		}
		q += " user:" + o
	}
	var res struct{ Items []gitHubRepo }
	err := g.api.do(ctx, http.MethodGet, "/search/repositories?"+url.Values{"q": {q}, "per_page": {"100"}}.Encode(), nil, &res)
	return res.Items, err
}

// graphQL runs a query or mutation and decodes its data into out (if not
// nil). GraphQL reports failures in the body, with a 200.
func (g *gitHub) graphQL(ctx context.Context, query string, vars map[string]any, out any) error {
	api := g.api
	api.root = strings.TrimSuffix(api.root, "/v3") // https://api.github.com, or an Enterprise Server's /api
	var res struct {
		Data   json.RawMessage
		Errors []struct{ Type, Message string }
	}
	if err := api.do(ctx, http.MethodPost, "/graphql", map[string]any{"query": query, "variables": vars}, &res); err != nil {
		return err
	}
	if len(res.Errors) > 0 {
		e := res.Errors[0]
		status := map[string]int{"NOT_FOUND": http.StatusNotFound, "FORBIDDEN": http.StatusForbidden, "RATE_LIMITED": http.StatusTooManyRequests,
			"RATE_LIMIT": http.StatusTooManyRequests}[e.Type]
		return api.refusal(cmp.Or(status, http.StatusUnprocessableEntity), e.Message)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(res.Data, out)
}
