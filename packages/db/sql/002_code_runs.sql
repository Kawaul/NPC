-- Trial code runs ("ทดสอบโค้ด"): sandboxed executions that do not affect scores.

CREATE TABLE code_runs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_id BIGINT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  source TEXT NOT NULL,
  input TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'error')),
  verdict TEXT CHECK (verdict IN ('OK', 'CE', 'RE', 'TLE', 'MLE', 'OLE', 'IE')),
  stdout TEXT NOT NULL DEFAULT '',
  stderr TEXT NOT NULL DEFAULT '',
  time_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  memory_kb INTEGER NOT NULL DEFAULT 0,
  compile_output TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX code_runs_queue_idx ON code_runs (status, created_at, id);
CREATE INDEX code_runs_user_created_idx ON code_runs (user_id, created_at DESC);
CREATE INDEX code_runs_problem_idx ON code_runs (problem_id, user_id);
