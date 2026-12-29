package store

import (
	"context"
	"testing"
	"testing/fstest"
	"time"
)

// Migration 0014 moves who set up the team's apps from four tables into one:
// nobody's app becomes "made by hand", and the history stays.
func TestForgeAppChangesMigrated(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	before := fstest.MapFS{}
	for name, f := range with(t, nil).(fstest.MapFS) {
		if name < "0014" {
			before[name] = f
		}
	}
	if err := migrate(ctx, db, before); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `
		INSERT INTO github_app_changes (action, by_user, host, slug, owner, was_slug, was_owner) VALUES
			('created', 'alice', 'github.com', 'old', 'alice', '', ''), ('replaced', 'bob', 'github.com', 'new', 'bob', 'old', 'alice');
		INSERT INTO github_apps (host, owner, created_by, app_id, slug, personal) VALUES ('github.com', 'acme', 'bob', 42, 'new', false);
		INSERT INTO gitlab_apps (host, created_by, created_at, application_id) VALUES
			('gitlab.com', 'alice', '2026-01-02', ''), ('gl.corp', 'bob', '2026-02-03', 'id2');
		INSERT INTO gitlab_app_changes (action, by_user, host, application_id, was_application_id) VALUES
			('created', 'carol', 'gl.corp', 'id1', ''), ('replaced', 'bob', 'gl.corp', 'id2', 'id1'), ('removed', 'dan', 'gl.gone', '', 'id9')`); err != nil {
		t.Fatal(err)
	}
	if err := migrate(ctx, db, embedded(t)); err != nil {
		t.Fatal(err)
	}
	s := &Store{db: db}
	latest := func() map[string]ForgeAppChange {
		t.Helper()
		all, err := s.ForgeAppChanges(ctx)
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]ForgeAppChange{}
		for _, c := range all {
			if c.At.IsZero() {
				t.Errorf("%s changed at no time", c.Host)
			}
			if c.Host != "gitlab.com" { // the others' is when this test ran
				c.At = time.Time{}
			}
			out[c.Host] = c
		}
		return out
	}
	got := latest()
	for host, want := range map[string]ForgeAppChange{
		// Transferred to acme since: the owner is the one now.
		"github.com": {Forge: "github", Action: "replaced", By: "bob", AppID: "42", Name: "new", Owner: "acme", WasName: "old", WasOwner: "alice"},
		// From before changes and ids were kept.
		"gitlab.com": {Forge: "gitlab", Action: "created", By: "alice", At: got["gitlab.com"].At},
		"gl.corp":    {Forge: "gitlab", Action: "replaced", By: "bob", AppID: "id2", Name: "id2", WasName: "id1"},
		"gl.gone":    {Forge: "gitlab", Action: "removed", By: "dan", WasName: "id9"},
	} {
		want.Host = host
		if got[host] != want {
			t.Errorf("%s:\ngot  %+v\nwant %+v", host, got[host], want)
		}
	}
	if at := got["gitlab.com"].At; at.Format(time.DateOnly) != "2026-01-02" {
		t.Errorf("gitlab.com's application was set up at %s", at)
	}

	// There is one GitHub App, whatever its host; only the one in place changes owner.
	if err := s.AddForgeAppChange(ctx, ForgeAppChange{Forge: "github", Host: "ghe.corp", Action: "replaced", By: "eve", AppID: "43", Name: "ghe", Owner: "eve", Personal: true}); err != nil {
		t.Fatal(err)
	}
	s.GitHubAppOwner(ctx, "42", "nobody", false)
	s.GitHubAppOwner(ctx, "43", "corp", false)
	if got := latest(); len(got) != 4 || got["ghe.corp"].Owner != "corp" || got["ghe.corp"].Personal || got["github.com"].Forge != "" {
		t.Errorf("after another GitHub App: %+v", got)
	}
}

// Snapshots stored before a field was dropped (head_sha) are still read.
func TestOldPullRequestSnapshot(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	if err := migrate(ctx, db, embedded(t)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO threads (id, owner_id, title, repo_url, base_branch, branch, model, effort, status, mode, runner_token)
		VALUES ('t', 'alice', '', '', '', '', '', '', '', '', '')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO pull_requests (thread_id, data) VALUES ('t', '{"summary": {"number": 7, "state": "PULL_STATE_OPEN"}, "headSha": "abc"}')`); err != nil {
		t.Fatal(err)
	}
	s := New(db)
	if pr, err := s.PullRequest(ctx, "t"); err != nil || pr.Summary.Number != 7 {
		t.Errorf("got %v, %v", pr, err)
	}
	if due, err := s.PullRequestsToPoll(ctx); err != nil || len(due) != 1 || due[0].OwnerID != "alice" || due[0].State != "PULL_STATE_OPEN" {
		t.Errorf("to poll: %v, %v", due, err)
	}
}
