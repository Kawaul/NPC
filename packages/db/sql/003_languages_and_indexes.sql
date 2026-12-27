-- Problem-level language list (only languages with a judge adapter are accepted)
-- plus indexes for trial-run retention and contest-scoped scoreboard queries.

ALTER TABLE problems
  ADD COLUMN languages TEXT[] NOT NULL DEFAULT ARRAY['python3']::TEXT[];
ALTER TABLE problems
  ADD CONSTRAINT problems_languages_not_empty CHECK (cardinality(languages) > 0);

CREATE INDEX code_runs_cleanup_idx ON code_runs (finished_at)
  WHERE status IN ('done', 'error');

CREATE INDEX submissions_contest_done_idx
  ON submissions (contest_id, problem_id, user_id)
  WHERE status = 'done';
