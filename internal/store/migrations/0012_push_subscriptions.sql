-- Web push subscriptions, one per browser (internal/api/push.go). p256dh and
-- auth are what payloads are encrypted to: routing data, not credentials, as
-- nothing can be pushed without the API's VAPID key (Secret banda-push).
CREATE TABLE push_subscriptions (
  endpoint   text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh     bytea NOT NULL,
  auth       bytea NOT NULL,
  kinds      text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON push_subscriptions (user_id);
