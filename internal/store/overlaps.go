package store

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// diffPath is a file's path in a unified diff header, as web/src/lib/diff.ts reads it.
var diffPath = regexp.MustCompile(`^diff --git a/.* b/(.*)$`)

// readDiff is the files a unified diff changes, sorted, and how many lines it adds and removes.
func readDiff(diff string) (paths []string, additions, deletions int) {
	hunk := false // else a file's header
	for line := range strings.Lines(diff) {
		switch line = strings.TrimSuffix(line, "\n"); {
		case strings.HasPrefix(line, "diff --git "):
			hunk = false
			if m := diffPath.FindStringSubmatch(line); m != nil {
				paths = append(paths, m[1])
			}
		case strings.HasPrefix(line, "@@"):
			hunk = true
		case hunk && strings.HasPrefix(line, "+"):
			additions++
		case hunk && strings.HasPrefix(line, "-"):
			deletions++
		}
	}
	slices.Sort(paths)
	return slices.Compact(paths), additions, deletions
}

// SetDiff stores the thread's diff and the files it changes, and reports whether it differs from the last
// one. Call it in the Update of t.
func (s *Store) SetDiff(ctx context.Context, t *Thread, diff string) (bool, error) {
	tag, err := s.db.Exec(ctx, `UPDATE threads SET diff = $2 WHERE id = $1 AND diff <> $2`, t.ID, diff)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	var paths []string
	paths, t.Additions, t.Deletions = readDiff(diff)
	if _, err := s.db.Exec(ctx, `DELETE FROM thread_paths WHERE thread_id = $1`, t.ID); err != nil {
		return false, err
	}
	_, err = s.db.Exec(ctx, `INSERT INTO thread_paths (thread_id, path) SELECT $1, unnest($2::text[])`, t.ID, paths)
	return true, err
}

// Overlap is another thread whose diff changes some of the same files.
type Overlap struct {
	Of      string // the thread it overlaps with
	ID      string
	Title   string
	OwnerID string
	Status  string
	Paths   []string // sorted
}

// Overlaps returns, for each of the threads ids, the other threads on its repository and base branch that
// change some of the same files. Both must have changed since since and not be settled by their owners;
// the threads of one race or fork, and a fork and its source, are alternatives, not overlaps.
func (s *Store) Overlaps(ctx context.Context, ids []string, since time.Time) ([]Overlap, error) {
	return all[Overlap](ctx, s, `SELECT me.id, o.id, o.title, o.owner_id, o.status, array_agg(p.path ORDER BY p.path)`+overlapping+`
		GROUP BY me.id, o.id ORDER BY o.updated_at DESC`, ids, since)
}

// OverlapCount is how many threads the thread ID overlaps with, and the titles of the newest three.
type OverlapCount struct {
	ID     string
	N      int32
	Titles []string
}

// OverlapCounts are the Overlaps of many threads in short, for a list; those without any are left out.
func (s *Store) OverlapCounts(ctx context.Context, ids []string, since time.Time) ([]OverlapCount, error) {
	// Planned for these ids each time: the plan Postgres would keep expects ten, and takes many times longer for a board.
	return all[OverlapCount](ctx, s, `SELECT id, count(*), (array_agg(title ORDER BY created_at DESC, other COLLATE "C"))[:3]
		FROM (SELECT DISTINCT me.id, o.id AS other, o.title, o.created_at`+overlapping+`) x GROUP BY id`, pgx.QueryExecModeCacheDescribe, ids, since)
}

const overlapping = `
		FROM threads me
		JOIN thread_paths mp ON mp.thread_id = me.id
		JOIN thread_paths p ON p.path = mp.path AND p.thread_id <> me.id
		JOIN threads o ON o.id = p.thread_id
		WHERE me.id = ANY($1) AND me.repo_url <> '' AND o.repo_url = me.repo_url AND o.base_branch = me.base_branch
			AND me.updated_at > $2 AND o.updated_at > $2
			AND NOT EXISTS (SELECT 1 FROM thread_views v WHERE v.user_id = me.owner_id AND v.thread_id = me.id AND v.settled_at IS NOT NULL)
			AND NOT EXISTS (SELECT 1 FROM thread_views v WHERE v.user_id = o.owner_id AND v.thread_id = o.id AND v.settled_at IS NOT NULL)
			AND NOT (me.race_id <> '' AND me.race_id = o.race_id) AND me.forked_from <> o.id AND o.forked_from <> me.id`

// ClaimOverlap reports whether threads a and b share a file they weren't told about yet, and records
// that they were told about paths.
func (s *Store) ClaimOverlap(ctx context.Context, a, b string, paths []string) (bool, error) {
	if a > b {
		a, b = b, a
	}
	tag, err := s.db.Exec(ctx, `INSERT INTO overlap_notices (a, b, paths) VALUES ($1, $2, $3)
		ON CONFLICT (a, b) DO UPDATE SET paths = ARRAY(SELECT DISTINCT unnest(overlap_notices.paths || excluded.paths) ORDER BY 1)
		WHERE NOT excluded.paths <@ overlap_notices.paths`, a, b, paths)
	return tag.RowsAffected() > 0, err
}
