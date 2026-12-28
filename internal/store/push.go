package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// PushSubscription is one browser's web push subscription.
type PushSubscription struct {
	Endpoint     string
	UserID       string
	P256dh, Auth []byte
	Kinds        []string
}

// PutPushSubscription stores it for the user, who takes it over if the
// browser was someone else's, and marks it seen now.
func (s *Store) PutPushSubscription(ctx context.Context, p PushSubscription) error {
	_, err := s.db.Exec(ctx, `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, kinds) VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, p256dh = $3, auth = $4, kinds = $5, last_seen = now()`,
		p.Endpoint, p.UserID, p.P256dh, p.Auth, p.Kinds)
	return err
}

// DeletePushSubscription deletes it; with a user, only if it is theirs.
func (s *Store) DeletePushSubscription(ctx context.Context, endpoint, userID string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1 AND ($2 = '' OR user_id = $2)`, endpoint, userID)
	return err
}

// PushSubscriptions are the user's subscriptions, or with no user everyone's.
func (s *Store) PushSubscriptions(ctx context.Context, userID string) ([]PushSubscription, error) {
	rows, err := s.db.Query(ctx, `SELECT endpoint, user_id, p256dh, auth, kinds FROM push_subscriptions
		WHERE $1 = '' OR user_id = $1 ORDER BY created_at`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[PushSubscription])
}

// PrunePushSubscriptions deletes those unseen since before.
func (s *Store) PrunePushSubscriptions(ctx context.Context, before time.Time) error {
	_, err := s.db.Exec(ctx, `DELETE FROM push_subscriptions WHERE last_seen < $1`, before)
	return err
}
