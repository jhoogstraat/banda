-- How many lines each thread's diff adds and removes, kept with the diff:
-- lists show them without reading it. Existing diffs are counted by their
-- lines' first character, without the "+++ b/x" and "--- a/x" headers.
-- '' is every thread column's empty value, so an insert names only what is set.
ALTER TABLE threads ADD COLUMN additions int NOT NULL DEFAULT 0,
  ADD COLUMN deletions int NOT NULL DEFAULT 0,
  ALTER COLUMN title SET DEFAULT '', ALTER COLUMN repo_url SET DEFAULT '',
  ALTER COLUMN base_branch SET DEFAULT '', ALTER COLUMN branch SET DEFAULT '',
  ALTER COLUMN model SET DEFAULT '', ALTER COLUMN effort SET DEFAULT '';
UPDATE threads SET additions = (SELECT count(*) FROM regexp_matches(diff, '^\+(?!\+\+ )', 'gn')),
  deletions = (SELECT count(*) FROM regexp_matches(diff, '^-(?!-- )', 'gn')) WHERE diff <> '';
