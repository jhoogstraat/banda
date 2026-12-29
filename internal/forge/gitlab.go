package forge

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

type gitLab struct {
	api     client
	host    string
	project string // the project's path in the API
}

type (
	gitLabUser struct {
		ID        int64
		Username  string
		AvatarURL string `json:"avatar_url"`
	}
	mergeRequest struct {
		IID                 int
		Title               string
		Description         string
		State               string
		Draft               bool
		WebURL              string `json:"web_url"`
		SourceBranch        string `json:"source_branch"`
		TargetBranch        string `json:"target_branch"`
		DetailedMergeStatus string `json:"detailed_merge_status"`
		HasConflicts        bool   `json:"has_conflicts"`
		ChangesCount        string `json:"changes_count"` // "1000+" beyond that
		Labels              []string
		Author              gitLabUser
		MergeUser           gitLabUser `json:"merge_user"`
		Reviewers           []gitLabUser
		CreatedAt           *time.Time         `json:"created_at"`
		MergedAt            *time.Time         `json:"merged_at"`
		HeadPipeline        struct{ ID int64 } `json:"head_pipeline"`
	}
	job struct {
		Name, Stage, Status string
		AllowFailure        bool       `json:"allow_failure"`
		WebURL              string     `json:"web_url"`
		StartedAt           *time.Time `json:"started_at"`
		FinishedAt          *time.Time `json:"finished_at"`
	}
	discussion struct {
		ID             string
		IndividualNote bool `json:"individual_note"`
		Notes          []struct {
			ID                           int64
			Body                         string
			Author                       gitLabUser
			System, Resolvable, Resolved bool
			CreatedAt                    *time.Time `json:"created_at"`
			Position                     struct {
				NewPath string `json:"new_path"`
				OldPath string `json:"old_path"`
				NewLine int32  `json:"new_line"`
			}
		}
	}
)

func (g *gitLab) Find(ctx context.Context, branch string) (int, error) {
	var mrs []mergeRequest
	err := g.api.do(ctx, http.MethodGet, g.project+"/merge_requests?"+url.Values{"state": {"opened"}, "source_branch": {branch}}.Encode(), nil, &mrs)
	if err != nil || len(mrs) == 0 {
		return 0, err
	}
	return mrs[0].IID, nil
}

// GitLab marks a draft by its title's prefix.
var draftPrefix = regexp.MustCompile(`(?i)^\s*(\[draft\]|\(draft\)|draft:|draft -|\[wip\]|wip:)\s*`)

func draftTitle(title string, draft bool) string {
	title = draftPrefix.ReplaceAllString(title, "")
	if draft {
		return "Draft: " + title
	}
	return title
}

func (g *gitLab) Create(ctx context.Context, n New) (int, error) {
	var mr mergeRequest
	err := g.api.do(ctx, http.MethodPost, g.project+"/merge_requests", map[string]string{"title": draftTitle(n.Title, n.Draft), "description": n.Body,
		"source_branch": n.Head, "target_branch": n.Base}, &mr)
	return mr.IID, err
}

// mr is a merge request's path in the API.
func (g *gitLab) mr(number int) string { return fmt.Sprintf("%s/merge_requests/%d", g.project, number) }

// blocked are GitLab's detailed merge statuses that wait on something, in words.
var blocked = map[string]string{
	"not_approved": "Not approved yet", "ci_must_pass": "The pipeline must pass", "ci_still_running": "The pipeline is still running",
	"discussions_not_resolved": "Unresolved discussions", "draft_status": "A draft: mark it ready first", "need_rebase": "Needs a rebase onto the target branch",
	"blocked_status": "Blocked by another merge request", "not_open": "Not open", "jira_association_missing": "Needs a Jira issue",
	"requested_changes": "Changes were requested", "merge_request_blocked": "Blocked by another merge request", "security_policy_violations": "Blocked by a security policy",
}

// ponytail: the first 100 jobs and discussions; a longer conversation shows its start.
func (g *gitLab) Get(ctx context.Context, number int) (*bandav1.PullRequest, error) {
	var mr mergeRequest
	if err := g.api.do(ctx, http.MethodGet, g.mr(number), nil, &mr); err != nil {
		return nil, err
	}
	var (
		jobs      []job
		approvals struct {
			ApprovedBy []struct{ User gitLabUser } `json:"approved_by"`
		}
		// Only this list says who requested changes; the merge request's doesn't.
		asked []struct {
			User  gitLabUser
			State string
		}
		discussions []discussion
	)
	err := together(
		func() error {
			if mr.HeadPipeline.ID == 0 {
				return nil
			}
			return g.api.do(ctx, http.MethodGet, fmt.Sprintf("%s/pipelines/%d/jobs?per_page=100", g.project, mr.HeadPipeline.ID), nil, &jobs)
		},
		func() error { return g.api.do(ctx, http.MethodGet, g.mr(number)+"/approvals", nil, &approvals) },
		func() error { return g.api.do(ctx, http.MethodGet, g.mr(number)+"/reviewers", nil, &asked) },
		func() error {
			return g.api.do(ctx, http.MethodGet, g.mr(number)+"/discussions?per_page=100", nil, &discussions)
		})
	if err != nil {
		return nil, err
	}
	out := &bandav1.PullRequest{
		Summary: &bandav1.PullRequestSummary{Forge: GitLab, Number: int32(number), Url: mr.WebURL, Title: mr.Title,
			State: bandav1.PullState_PULL_STATE_OPEN},
		Body: mr.Description, Author: mr.Author.Username, HeadBranch: mr.SourceBranch, BaseBranch: mr.TargetBranch, Labels: mr.Labels,
		CreatedAt: stamp(mr.CreatedAt), MergedAt: stamp(mr.MergedAt), MergedBy: mr.MergeUser.Username, MergeMethods: []string{"merge", "squash"},
	}
	if n, err := strconv.Atoi(strings.TrimSuffix(mr.ChangesCount, "+")); err == nil {
		out.ChangedFiles = int32(n)
	}
	s := out.Summary
	switch {
	case mr.State == "merged":
		s.State = bandav1.PullState_PULL_STATE_MERGED
	case mr.State == "closed":
		s.State = bandav1.PullState_PULL_STATE_CLOSED
	case mr.Draft:
		s.State = bandav1.PullState_PULL_STATE_DRAFT
	}
	if s.State == bandav1.PullState_PULL_STATE_OPEN || s.State == bandav1.PullState_PULL_STATE_DRAFT {
		switch st := mr.DetailedMergeStatus; {
		case mr.HasConflicts || st == "conflict" || st == "broken_status":
			s.Mergeable = bandav1.Mergeable_MERGEABLE_CONFLICTS
		case st == "mergeable":
			s.Mergeable = bandav1.Mergeable_MERGEABLE_CLEAN
		case blocked[st] != "":
			s.Mergeable, out.MergeDetail = bandav1.Mergeable_MERGEABLE_BLOCKED, blocked[st]
		}
	}
	for i := len(jobs) - 1; i >= 0; i-- { // GitLab lists the newest first
		j := jobs[i]
		c := &bandav1.PullRequestCheck{Name: j.Stage + " / " + j.Name, Status: j.Status, Url: j.WebURL, StartedAt: stamp(j.StartedAt),
			CompletedAt: stamp(j.FinishedAt), State: bandav1.ChecksState_CHECKS_STATE_PENDING}
		switch j.Status {
		case "success":
			c.State = bandav1.ChecksState_CHECKS_STATE_PASSING
		case "failed":
			c.State = bandav1.ChecksState_CHECKS_STATE_FAILING
			if j.AllowFailure {
				c.State = bandav1.ChecksState_CHECKS_STATE_SKIPPED
			}
		case "canceled", "canceling", "skipped", "manual":
			c.State = bandav1.ChecksState_CHECKS_STATE_SKIPPED
		}
		out.Checks = append(out.Checks, c)
	}
	s.Checks = Rollup(out.Checks)
	approved := map[string]bool{}
	for _, a := range approvals.ApprovedBy {
		approved[a.User.Username] = true
		out.Reviewers = append(out.Reviewers, &bandav1.PullRequestReviewer{Login: a.User.Username, State: bandav1.ReviewState_REVIEW_STATE_APPROVED})
	}
	for _, r := range asked {
		if approved[r.User.Username] {
			continue
		}
		state := bandav1.ReviewState_REVIEW_STATE_REQUESTED
		if r.State == "requested_changes" {
			state = bandav1.ReviewState_REVIEW_STATE_CHANGES_REQUESTED
		}
		out.Reviewers = append(out.Reviewers, &bandav1.PullRequestReviewer{Login: r.User.Username, State: state})
	}
	s.Review = reviewRollup(out.Reviewers)
	for _, d := range discussions {
		first := ""
		for _, n := range d.Notes {
			if n.System {
				continue
			}
			id := strconv.FormatInt(n.ID, 10)
			c := &bandav1.PullRequestComment{Id: id, Author: n.Author.Username, Body: n.Body, CreatedAt: stamp(n.CreatedAt), Url: mr.WebURL + "#note_" + id,
				ReplyTo: first, Path: cmp.Or(n.Position.NewPath, n.Position.OldPath), Line: n.Position.NewLine}
			if !d.IndividualNote {
				c.ThreadId = d.ID
				if first == "" {
					first, c.Resolved = id, n.Resolved
				}
			}
			out.Comments = append(out.Comments, c)
		}
	}
	return out, nil
}

func (g *gitLab) Update(ctx context.Context, pr *bandav1.PullRequest, e Edit) error {
	path, edit := g.mr(int(pr.Summary.Number)), map[string]any{}
	if e.Body != nil {
		edit["description"] = *e.Body
	}
	title := pr.Summary.Title
	if e.Title != nil {
		title = *e.Title
		edit["title"] = title
	}
	if e.Draft != nil {
		edit["title"] = draftTitle(title, *e.Draft)
	}
	if len(e.Reviewers) > 0 { // GitLab takes the whole list, by id
		var mr mergeRequest
		if err := g.api.do(ctx, http.MethodGet, path, nil, &mr); err != nil {
			return err
		}
		var ids []int64
		for _, r := range mr.Reviewers {
			ids = append(ids, r.ID)
		}
		for _, name := range e.Reviewers {
			var users []gitLabUser
			if err := g.api.do(ctx, http.MethodGet, "/users?"+url.Values{"username": {name}}.Encode(), nil, &users); err != nil {
				return err
			}
			if len(users) == 0 {
				return &Error{Code: NotFound, Msg: "GitLab has no user " + name}
			}
			ids = append(ids, users[0].ID)
		}
		edit["reviewer_ids"] = ids
	}
	if len(e.AddLabels) > 0 {
		edit["add_labels"] = strings.Join(e.AddLabels, ",")
	}
	if len(e.RemoveLabels) > 0 {
		edit["remove_labels"] = strings.Join(e.RemoveLabels, ",")
	}
	return g.api.do(ctx, http.MethodPut, path, edit, nil)
}

func (g *gitLab) Merge(ctx context.Context, number int, method string) error {
	if method != "merge" && method != "squash" {
		return &Error{Code: Refused, Msg: "GitLab merges with merge or squash"}
	}
	err := g.api.do(ctx, http.MethodPut, g.mr(number)+"/merge", map[string]bool{"squash": method == "squash"}, nil)
	if Status(err) == http.StatusMethodNotAllowed { // all GitLab says for anything blocking a merge
		return &Error{Code: Refused, Msg: "GitLab won't merge this yet: see what blocks it above"}
	}
	return err
}

func (g *gitLab) Comment(ctx context.Context, number int, body, thread string) error {
	path := g.mr(number) + "/notes" // a note: a new discussion would be a thread to resolve, which can block merging
	if thread != "" {
		path = g.mr(number) + "/discussions/" + url.PathEscape(thread) + "/notes"
	}
	return g.api.do(ctx, http.MethodPost, path, map[string]string{"body": body}, nil)
}

func (g *gitLab) Resolve(ctx context.Context, number int, thread string, resolved bool) error {
	return g.api.do(ctx, http.MethodPut, g.mr(number)+"/discussions/"+url.PathEscape(thread), map[string]bool{"resolved": resolved}, nil)
}

// ponytail: the first 100 members and labels.
func (g *gitLab) Choices(ctx context.Context) (*bandav1.PullRequestChoicesResponse, error) {
	var members []gitLabUser
	var labels []struct{ Name string }
	err := together(
		func() error {
			return g.api.do(ctx, http.MethodGet, g.project+"/members/all?per_page=100", nil, &members)
		},
		func() error { return g.api.do(ctx, http.MethodGet, g.project+"/labels?per_page=100", nil, &labels) })
	if err != nil {
		return nil, err
	}
	out := &bandav1.PullRequestChoicesResponse{}
	for _, m := range members {
		out.Reviewers = append(out.Reviewers, m.Username)
	}
	for _, l := range labels {
		out.Labels = append(out.Labels, l.Name)
	}
	return out, nil
}

func (g *gitLab) Repos(ctx context.Context, query string) ([]*bandav1.ForgeRepo, error) {
	q := url.Values{"membership": {"true"}, "order_by": {"last_activity_at"}, "per_page": {"100"}}
	if query != "" {
		q.Set("search", query)
	}
	var projects []struct {
		Path        string `json:"path_with_namespace"`
		Description string
	}
	if err := g.api.do(ctx, http.MethodGet, "/projects?"+q.Encode(), nil, &projects); err != nil {
		return nil, err
	}
	var out []*bandav1.ForgeRepo
	for _, p := range projects {
		out = append(out, &bandav1.ForgeRepo{Url: "https://" + g.host + "/" + p.Path + ".git", Name: p.Path, Description: p.Description, Forge: GitLab})
	}
	return out, nil
}
