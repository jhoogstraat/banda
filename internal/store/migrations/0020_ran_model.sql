-- What the agent last ran on (see Thread.RanModel), for the note under the one that switches.
ALTER TABLE threads ADD COLUMN ran_model text NOT NULL DEFAULT '', ADD COLUMN ran_effort text NOT NULL DEFAULT '';
UPDATE threads SET ran_model = model, ran_effort = effort;
