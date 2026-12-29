package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// PushSubscription is one browser's web push subscription, or the phone
// app's: its Endpoint is then an Expo push token, without keys.
type PushSubscription struct {
	Endpoint     string
	UserID       string
	P256dh, Auth []byte
	Kinds        []string
	AppSession   string // the app session that made it, "" for a browser's
}

// PutPushSubscription stores it for the user, who takes it over if the
// browser was someone else's, and marks it seen now. An app session has one: a
// phone's new token takes the place of its old one.
func (s *Store) PutPushSubscription(ctx context.Context, p PushSubscription) error {
	_, err := s.db.Exec(ctx, `WITH old AS (DELETE FROM push_subscriptions WHERE app_session = nullif($6, '') AND endpoint <> $1)
		INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, kinds, app_session)
		VALUES ($1, $2, coalesce($3, ''::bytea), coalesce($4, ''::bytea), $5, nullif($6, ''))
		ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
			kinds = excluded.kinds, app_session = excluded.app_session, last_seen = now()`,
		p.Endpoint, p.UserID, p.P256dh, p.Auth, p.Kinds, p.AppSession)
	return err
}

// DeletePushSubscription deletes it; with a user, only if it is theirs.
func (s *Store) DeletePushSubscription(ctx context.Context, endpoint, userID string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1 AND ($2 = '' OR user_id = $2)`, endpoint, userID)
	return err
}

// PushSubscriptions are the user's subscriptions, or with no user everyone's,
// without those of an app session that expired and isn't pruned yet.
func (s *Store) PushSubscriptions(ctx context.Context, userID string) ([]PushSubscription, error) {
	rows, err := s.db.Query(ctx, `SELECT endpoint, user_id, p256dh, auth, kinds, coalesce(app_session, '') FROM push_subscriptions
		WHERE ($1 = '' OR user_id = $1) AND (app_session IS NULL OR app_session IN (SELECT id FROM app_sessions WHERE expires_at > now()))
		ORDER BY created_at`, userID)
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
