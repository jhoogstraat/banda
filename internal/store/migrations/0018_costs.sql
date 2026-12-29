-- What a thread cost. claude reports its session's total with each turn, and
-- Banda 1.1.0 stored that as the turn's cost. Those events stay as they are: a
-- thread cost what its sessions' last totals add up to (a smaller total than
-- the one before is a new session's). The runner reports each turn's own now.
ALTER TABLE threads ADD COLUMN cost_usd double precision NOT NULL DEFAULT 0;
UPDATE threads SET cost_usd = c.total FROM (
  SELECT thread_id, sum(cost) FILTER (WHERE next IS NULL OR next < cost) AS total
  FROM (SELECT thread_id, cost, lead(cost) OVER (PARTITION BY thread_id ORDER BY seq) AS next
    FROM (SELECT thread_id, seq, (body->'turnEnded'->>'costUsd')::float8 AS cost FROM events WHERE kind = 'turnEnded') e
    WHERE cost IS NOT NULL) t
  GROUP BY thread_id) c WHERE c.thread_id = threads.id;
