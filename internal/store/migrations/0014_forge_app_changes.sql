-- Every time someone signed in set up, replaced or removed the team's app on
-- a forge (a GitHub App, a GitLab application), so a change everyone's
-- connections depend on is never silent. The latest one of an app also says
-- who set it up: an app it doesn't describe was made by hand (Helm, GitOps).
-- An app's keys are in its Kubernetes Secret, never here.
CREATE TABLE forge_app_changes (
  id        bigserial PRIMARY KEY,
  forge     text NOT NULL,
  host      text NOT NULL,
  action    text NOT NULL CHECK (action IN ('created', 'replaced', 'removed')),
  by_user   text NOT NULL,
  at        timestamptz NOT NULL DEFAULT now(),
  -- The app it put in place (empty on remove). app_id '' is from before ids
  -- were kept, and counts as describing the app in place.
  app_id    text NOT NULL DEFAULT '',
  name      text NOT NULL DEFAULT '',
  owner     text NOT NULL DEFAULT '',
  -- A user account owns it: it then reaches every repository it is installed
  -- on, whatever their access.
  personal  boolean NOT NULL DEFAULT false,
  -- The one it replaced or removed (empty on create).
  was_name  text NOT NULL DEFAULT '',
  was_owner text NOT NULL DEFAULT ''
);

INSERT INTO forge_app_changes (forge, host, action, by_user, at, name, owner, was_name, was_owner)
  SELECT 'github', host, action, by_user, at, slug, owner, was_slug, was_owner FROM github_app_changes ORDER BY id;
INSERT INTO forge_app_changes (forge, host, action, by_user, at, app_id, name, was_name)
  SELECT 'gitlab', host, action, by_user, at, application_id, application_id, was_application_id FROM gitlab_app_changes ORDER BY id;

-- What only the apps' own rows knew: GitHub's id, and its owner now.
UPDATE forge_app_changes c SET app_id = coalesce(nullif(a.app_id, 0)::text, ''), owner = a.owner, personal = a.personal
  FROM github_apps a WHERE c.id = (SELECT max(id) FROM forge_app_changes WHERE forge = 'github') AND c.action <> 'removed';

-- Apps set up before changes were kept.
INSERT INTO forge_app_changes (forge, host, action, by_user, at, app_id, name, owner, personal)
  SELECT 'github', host, 'created', created_by, created_at, coalesce(nullif(app_id, 0)::text, ''), slug, owner, personal
  FROM github_apps WHERE NOT EXISTS (SELECT 1 FROM github_app_changes);
INSERT INTO forge_app_changes (forge, host, action, by_user, at, app_id, name)
  SELECT 'gitlab', host, 'created', created_by, created_at, application_id, application_id
  FROM gitlab_apps a WHERE NOT EXISTS (SELECT 1 FROM gitlab_app_changes c WHERE c.host = a.host);

DROP TABLE github_apps, github_app_changes, gitlab_apps, gitlab_app_changes;
