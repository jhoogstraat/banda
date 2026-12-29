-- Sign-ins of the phone app (internal/api/appsession.go). token_hash is the
-- SHA-256 of the bearer token, which only the phone has; expires_at is fixed
-- at the sign-in.
CREATE TABLE app_sessions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  device     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON app_sessions (user_id);

-- The app session a subscription was made with, whose end ends it; null for a
-- browser's. The endpoint is then an Expo push token, which has no keys.
ALTER TABLE push_subscriptions ADD COLUMN app_session text REFERENCES app_sessions(id) ON DELETE CASCADE;
