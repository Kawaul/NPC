-- NPC initial schema (PostgreSQL)

CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'contestant' CHECK (role IN ('admin', 'contestant')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE contests (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);

CREATE TABLE problems (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  statement_md TEXT NOT NULL DEFAULT '',
  time_limit_ms INTEGER NOT NULL CHECK (time_limit_ms > 0),
  memory_limit_mb INTEGER NOT NULL CHECK (memory_limit_mb > 0),
  checker TEXT NOT NULL DEFAULT 'token' CHECK (checker IN ('exact', 'token', 'float')),
  float_epsilon DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE subtasks (
  id BIGSERIAL PRIMARY KEY,
  problem_id BIGINT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points >= 0),
  position INTEGER NOT NULL,
  UNIQUE (problem_id, key)
);

CREATE TABLE tests (
  id BIGSERIAL PRIMARY KEY,
  subtask_id BIGINT NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  position INTEGER NOT NULL,
  UNIQUE (subtask_id, key)
);
CREATE INDEX tests_subtask_idx ON tests (subtask_id);

CREATE TABLE contest_problems (
  contest_id BIGINT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  problem_id BIGINT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  PRIMARY KEY (contest_id, problem_id)
);

CREATE TABLE submissions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_id BIGINT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  contest_id BIGINT REFERENCES contests(id) ON DELETE SET NULL,
  language TEXT NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'judging', 'done', 'error')),
  verdict TEXT CHECK (verdict IN ('AC', 'WA', 'TLE', 'MLE', 'RE', 'CE', 'OLE', 'IE')),
  score INTEGER NOT NULL DEFAULT 0,
  max_score INTEGER NOT NULL DEFAULT 0,
  time_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  memory_kb INTEGER NOT NULL DEFAULT 0,
  compile_output TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX submissions_queue_idx ON submissions (status, created_at, id);
CREATE INDEX submissions_user_created_idx ON submissions (user_id, created_at DESC);
CREATE INDEX submissions_problem_idx ON submissions (problem_id, user_id);
-- At most one queued/judging submission per user per problem.
CREATE UNIQUE INDEX submissions_one_active_idx
  ON submissions (user_id, problem_id)
  WHERE status IN ('queued', 'judging');

CREATE TABLE test_results (
  submission_id BIGINT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  test_id BIGINT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL CHECK (verdict IN ('AC', 'WA', 'TLE', 'MLE', 'RE', 'CE', 'OLE', 'IE')),
  time_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  memory_kb INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  PRIMARY KEY (submission_id, test_id)
);

CREATE TABLE subtask_results (
  submission_id BIGINT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  subtask_id BIGINT NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  passed BOOLEAN NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (submission_id, subtask_id)
);

CREATE INDEX submissions_finished_idx ON submissions (finished_at) WHERE status = 'done';
