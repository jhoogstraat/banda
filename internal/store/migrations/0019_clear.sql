-- The Claude Code session that /clear started last and the last event before it.
ALTER TABLE threads ADD COLUMN session text NOT NULL DEFAULT '', ADD COLUMN cleared_seq bigint NOT NULL DEFAULT 0;
