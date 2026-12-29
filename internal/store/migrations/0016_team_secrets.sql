-- One table of secrets' names: the team's are those of user '', and each says
-- who set it last. The values live only in Kubernetes Secrets, as before.
ALTER TABLE secrets ADD COLUMN updated_by text NOT NULL DEFAULT '';
UPDATE secrets SET updated_by = user_id;
INSERT INTO secrets (user_id, name, updated_by, updated_at) SELECT '', name, updated_by, updated_at FROM team_secrets;
DROP TABLE team_secrets;
