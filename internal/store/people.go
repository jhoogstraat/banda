package store

import (
	"cmp"
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// User is a row of users.
type User struct {
	ID, Name, Email string // as they signed in last; dev auth knows only the id
	// EmailVerified is false when the identity provider said that it isn't.
	EmailVerified bool
	// GitName and GitEmail are theirs for commits; see Commits.
	GitName, GitEmail string
	// What their new threads start with when they don't say: a profile always,
	// the rest empty for Banda's default.
	DefaultProfile, DefaultModel, DefaultEffort, DefaultPermissionMode string
}

const userCols = "id, name, email, email_verified, git_name, git_email, default_profile, default_model, default_effort, default_permission_mode"

// Commits is the identity commits get: the user's choice, else their sign-in's.
func (u User) Commits() (name, email string) {
	return cmp.Or(u.GitName, u.Name), cmp.Or(u.GitEmail, u.Email)
}

func (s *Store) Users(ctx context.Context) ([]User, error) {
	rows, _ := s.db.Query(ctx, `SELECT `+userCols+` FROM users ORDER BY name`)
	return pgx.CollectRows(rows, pgx.RowToStructByName[User])
}

// User is the user with that id, who may never have signed in.
func (s *Store) User(ctx context.Context, id string) (User, error) {
	rows, _ := s.db.Query(ctx, `SELECT `+userCols+` FROM users WHERE id = $1`, id)
	u, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByName[User])
	if errors.Is(err, pgx.ErrNoRows) {
		return User{ID: id, Name: id, DefaultProfile: "engineer"}, nil
	}
	return u, err
}

// SetUser sets columns of a user, adding them first if they are new, named by
// their id.
func (s *Store) SetUser(ctx context.Context, id string, set map[string]any) error {
	if _, err := s.db.Exec(ctx, `INSERT INTO users (id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING`, id); err != nil || len(set) == 0 {
		return err
	}
	args, sets := pgx.NamedArgs{"id": id}, []string{}
	for column, v := range set {
		args[column] = v
		sets = append(sets, column+" = @"+column)
	}
	_, err := s.db.Exec(ctx, `UPDATE users SET `+strings.Join(sets, ", ")+` WHERE id = @id`, args)
	return err
}

// SetSnooze sets (or with nil clears) the viewer's snooze of a thread.
func (s *Store) SetSnooze(ctx context.Context, viewerID, threadID string, until *time.Time) error {
	_, err := s.db.Exec(ctx, `INSERT INTO thread_views (user_id, thread_id, snoozed_until) VALUES ($1, $2, $3)
		ON CONFLICT (user_id, thread_id) DO UPDATE SET snoozed_until = excluded.snoozed_until`, viewerID, threadID, until)
	return err
}

func (s *Store) SetSettled(ctx context.Context, viewerID, threadID string, settled bool) error {
	_, err := s.db.Exec(ctx, `INSERT INTO thread_views (user_id, thread_id, settled_at)
		VALUES ($1, $2, CASE WHEN $3 THEN now() END)
		ON CONFLICT (user_id, thread_id) DO UPDATE SET settled_at = excluded.settled_at`, viewerID, threadID, settled)
	return err
}

// SettledAt is when the viewer settled the thread; nil if they haven't.
func (s *Store) SettledAt(ctx context.Context, viewerID, threadID string) (*time.Time, error) {
	var at *time.Time
	err := s.db.QueryRow(ctx, `SELECT settled_at FROM thread_views WHERE user_id = $1 AND thread_id = $2`, viewerID, threadID).Scan(&at)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return at, err
}

// MarkRead marks the thread read for the viewer up to its latest event.
func (s *Store) MarkRead(ctx context.Context, viewerID, threadID string) error {
	_, err := s.db.Exec(ctx, `INSERT INTO thread_views (user_id, thread_id, seen_seq) SELECT $1, id, last_seq FROM threads WHERE id = $2
		ON CONFLICT (user_id, thread_id) DO UPDATE SET seen_seq = greatest(thread_views.seen_seq, excluded.seen_seq)`, viewerID, threadID)
	return err
}

// Mention records that the users were mentioned by the event at seq, and
// marks the poster's own open mentions in the thread as answered.
func (s *Store) Mention(ctx context.Context, threadID string, seq int64, poster string, mentioned []string) error {
	if _, err := s.db.Exec(ctx, `UPDATE mentions SET answered_at = now()
		WHERE thread_id = $1 AND user_id = $2 AND answered_at IS NULL`, threadID, poster); err != nil {
		return err
	}
	for _, u := range mentioned {
		if _, err := s.db.Exec(ctx, `INSERT INTO mentions (thread_id, seq, user_id) VALUES ($1, $2, $3)
			ON CONFLICT DO NOTHING`, threadID, seq, u); err != nil {
			return err
		}
	}
	return nil
}
