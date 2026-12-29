package store

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/jackc/pgx/v5"
)

// AppSession is one sign-in of the phone app.
type AppSession struct {
	ID        string
	UserID    string
	TokenHash string // see TokenHash
	Device    string
	CreatedAt time.Time
	ExpiresAt time.Time
}

// ErrNoAppSession: unknown, expired, signed out or someone else's.
var ErrNoAppSession = connect.NewError(connect.CodeNotFound, "no such sign-in of the app")

func (s *Store) CreateAppSession(ctx context.Context, a AppSession) error {
	_, err := s.db.Exec(ctx, `INSERT INTO app_sessions (id, user_id, token_hash, device, expires_at) VALUES ($1, $2, $3, $4, $5)`,
		a.ID, a.UserID, a.TokenHash, a.Device, a.ExpiresAt)
	return err
}

const appSessionCols = `id, user_id, token_hash, device, created_at, expires_at`

// AppSession is the unexpired session of the token with this hash.
func (s *Store) AppSession(ctx context.Context, tokenHash string) (AppSession, error) {
	rows, err := s.db.Query(ctx, `SELECT `+appSessionCols+` FROM app_sessions WHERE token_hash = $1 AND expires_at > now()`, tokenHash)
	if err != nil {
		return AppSession{}, err
	}
	a, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[AppSession])
	if errors.Is(err, pgx.ErrNoRows) {
		return a, ErrNoAppSession
	}
	return a, err
}

// AppSessions are the user's unexpired sessions, newest first.
func (s *Store) AppSessions(ctx context.Context, userID string) ([]AppSession, error) {
	rows, err := s.db.Query(ctx, `SELECT `+appSessionCols+` FROM app_sessions WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[AppSession])
}

// DeleteAppSession deletes the user's session, its push subscription with it,
// and returns its token's hash.
func (s *Store) DeleteAppSession(ctx context.Context, id, userID string) (tokenHash string, err error) {
	err = s.db.QueryRow(ctx, `DELETE FROM app_sessions WHERE id = $1 AND user_id = $2 RETURNING token_hash`, id, userID).Scan(&tokenHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoAppSession
	}
	return tokenHash, err
}

// PruneAppSessions deletes the expired ones.
func (s *Store) PruneAppSessions(ctx context.Context) error {
	_, err := s.db.Exec(ctx, `DELETE FROM app_sessions WHERE expires_at <= now()`)
	return err
}
