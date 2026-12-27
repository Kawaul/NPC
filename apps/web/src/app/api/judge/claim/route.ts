import { setTimeout as sleep } from "node:timers/promises";
import { NextResponse, type NextRequest } from "next/server";
import {
  judgeClaimRequestSchema,
  MAX_JUDGE_ATTEMPTS,
  RUN_RETENTION_DAYS,
  type JudgeJob,
  type JudgeRunJob,
} from "@npc/shared";
import { getPool } from "@/lib/db";
import { isJudgeAuthorized } from "@/lib/judge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LONG_POLL_MS = 10_000;
const POLL_INTERVAL_MS = 400;
const REQUEUE_EVERY_MS = 2000;
const PRUNE_EVERY_MS = 10 * 60_000;

// Shared across long-poll requests in this server process: alternate trial
// runs and submissions as the first queue checked so neither starves.
let preferRunsNext = false;
let nextPruneAt = 0;

interface ClaimedRow {
  id: string;
  problem_id: string;
  language: string;
  source: string;
  attempts: number;
}
interface ClaimedRunRow {
  id: string;
  problem_id: string;
  language: string;
  source: string;
  input: string;
}
interface RunProblemRow {
  id: string;
  time_limit_ms: number;
  memory_limit_mb: number;
}
interface ProblemRow {
  id: string;
  slug: string;
  title: string;
  time_limit_ms: number;
  memory_limit_mb: number;
  checker: "exact" | "token" | "float";
  float_epsilon: number | null;
}
interface SubtaskRow {
  id: string;
  key: string;
  points: number;
  position: number;
}
interface TestRow {
  id: string;
  key: string;
  position: number;
  subtask_id: string;
}

/** Return jobs whose worker stopped renewing its lease to the queue (or fail them after N attempts). */
async function requeueStale(): Promise<void> {
  await getPool().query(
    `UPDATE submissions
     SET status = CASE WHEN attempts >= $1 THEN 'error' ELSE 'queued' END,
         verdict = CASE WHEN attempts >= $1 THEN 'IE' ELSE verdict END,
         compile_output = CASE WHEN attempts >= $1 THEN 'judging failed after maximum attempts' ELSE compile_output END,
         claimed_by = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         finished_at = CASE WHEN attempts >= $1 THEN now() ELSE finished_at END
     WHERE status = 'judging'
       AND lease_expires_at IS NOT NULL
       AND lease_expires_at < now()`,
    [MAX_JUDGE_ATTEMPTS],
  );
}

/** Return trial runs whose worker stopped renewing its lease to the queue. */
async function requeueStaleRuns(): Promise<void> {
  await getPool().query(
    `UPDATE code_runs
     SET status = CASE WHEN attempts >= $1 THEN 'error' ELSE 'queued' END,
         verdict = CASE WHEN attempts >= $1 THEN 'IE' ELSE verdict END,
         error_message = CASE WHEN attempts >= $1 THEN 'trial run failed after maximum attempts' ELSE error_message END,
         claimed_by = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         finished_at = CASE WHEN attempts >= $1 THEN now() ELSE finished_at END
     WHERE status = 'running'
       AND lease_expires_at IS NOT NULL
       AND lease_expires_at < now()`,
    [MAX_JUDGE_ATTEMPTS],
  );
}

/** Delete completed trial runs older than the retention window (small batches). */
async function pruneOldRuns(): Promise<void> {
  await getPool().query(
    `DELETE FROM code_runs
     WHERE id IN (
       SELECT id FROM code_runs
       WHERE status IN ('done', 'error')
         AND finished_at IS NOT NULL
         AND finished_at < now() - make_interval(days => $1)
       LIMIT 500
     )`,
    [RUN_RETENTION_DAYS],
  );
}

async function claimOneRun(workerId: string, leaseSeconds: number): Promise<JudgeRunJob | null> {
  const pool = getPool();
  const claimed = await pool.query<ClaimedRunRow>(
    `UPDATE code_runs r
     SET status = 'running',
         claimed_by = $1,
         claimed_at = now(),
         lease_expires_at = now() + make_interval(secs => $2::double precision),
         attempts = r.attempts + 1,
         started_at = COALESCE(r.started_at, now())
     WHERE r.id = (
       SELECT q.id FROM code_runs q
       WHERE q.status = 'queued'
       ORDER BY q.created_at ASC, q.id ASC
       FOR UPDATE OF q SKIP LOCKED
       LIMIT 1
     )
     RETURNING r.id, r.problem_id, r.language, r.source, r.input`,
    [workerId, leaseSeconds],
  );
  const row = claimed.rows[0];
  if (!row) return null;

  const problemRes = await pool.query<RunProblemRow>(
    "SELECT id, time_limit_ms, memory_limit_mb FROM problems WHERE id = $1",
    [row.problem_id],
  );
  const problem = problemRes.rows[0];
  if (!problem) {
    await pool.query(
      `UPDATE code_runs
       SET status = 'error', verdict = 'IE', error_message = 'problem not found',
           finished_at = now(), lease_expires_at = NULL
       WHERE id = $1`,
      [row.id],
    );
    return null;
  }

  return {
    runId: Number(row.id),
    language: row.language,
    source: row.source,
    input: row.input,
    timeLimitMs: problem.time_limit_ms,
    memoryLimitMb: problem.memory_limit_mb,
  };
}

/**
 * Atomically claim the next queued submission. Fairness: prefer users that
 * have no other submission currently being judged, then FIFO.
 */
async function claimOne(workerId: string, leaseSeconds: number): Promise<JudgeJob | null> {
  const pool = getPool();
  const claimed = await pool.query<ClaimedRow>(
    `UPDATE submissions s
     SET status = 'judging',
         claimed_by = $1,
         claimed_at = now(),
         lease_expires_at = now() + make_interval(secs => $2::double precision),
         attempts = s.attempts + 1,
         started_at = COALESCE(s.started_at, now())
     WHERE s.id = (
       SELECT q.id FROM submissions q
       WHERE q.status = 'queued'
       ORDER BY (SELECT count(*) FROM submissions a WHERE a.user_id = q.user_id AND a.status = 'judging') ASC,
                q.created_at ASC,
                q.id ASC
       FOR UPDATE OF q SKIP LOCKED
       LIMIT 1
     )
     RETURNING s.id, s.problem_id, s.language, s.source, s.attempts`,
    [workerId, leaseSeconds],
  );
  const row = claimed.rows[0];
  if (!row) return null;

  return buildJob(row);
}

async function buildJob(row: ClaimedRow): Promise<JudgeJob | null> {
  const pool = getPool();
  const problemRes = await pool.query<ProblemRow>(
    `SELECT id, slug, title, time_limit_ms, memory_limit_mb, checker, float_epsilon
     FROM problems WHERE id = $1`,
    [row.problem_id],
  );
  const problem = problemRes.rows[0];
  if (!problem) {
    await pool.query(
      `UPDATE submissions
       SET status = 'error', verdict = 'IE', compile_output = 'problem not found',
           finished_at = now(), lease_expires_at = NULL
       WHERE id = $1`,
      [row.id],
    );
    return null;
  }

  const [subtasksRes, testsRes] = await Promise.all([
    pool.query<SubtaskRow>(
      "SELECT id, key, points, position FROM subtasks WHERE problem_id = $1 ORDER BY position, id",
      [problem.id],
    ),
    pool.query<TestRow>(
      `SELECT t.id, t.key, t.position, t.subtask_id
       FROM tests t JOIN subtasks st ON st.id = t.subtask_id
       WHERE st.problem_id = $1
       ORDER BY t.position, t.id`,
      [problem.id],
    ),
  ]);

  const testsBySubtask = new Map<string, TestRow[]>();
  for (const t of testsRes.rows) {
    const list = testsBySubtask.get(String(t.subtask_id)) ?? [];
    list.push(t);
    testsBySubtask.set(String(t.subtask_id), list);
  }

  return {
    submissionId: Number(row.id),
    language: row.language,
    source: row.source,
    problem: {
      id: Number(problem.id),
      slug: problem.slug,
      title: problem.title,
      timeLimitMs: problem.time_limit_ms,
      memoryLimitMb: problem.memory_limit_mb,
      checker: problem.checker,
      floatEpsilon: problem.float_epsilon,
    },
    subtasks: subtasksRes.rows.map((s) => ({
      id: Number(s.id),
      key: s.key,
      points: s.points,
      position: s.position,
      tests: (testsBySubtask.get(String(s.id)) ?? []).map((t) => ({
        id: Number(t.id),
        key: t.key,
        position: t.position,
      })),
    })),
    attempt: row.attempts,
  };
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isJudgeAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const parsed = judgeClaimRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }
  const { workerId, leaseSeconds } = parsed.data;
  const headers = { "cache-control": "no-store" };

  try {
    const deadline = Date.now() + LONG_POLL_MS;
    let lastRequeue = 0;
    for (;;) {
      if (Date.now() - lastRequeue >= REQUEUE_EVERY_MS) {
        await Promise.all([requeueStale(), requeueStaleRuns()]);
        lastRequeue = Date.now();
      }
      if (Date.now() >= nextPruneAt) {
        nextPruneAt = Date.now() + PRUNE_EVERY_MS;
        await pruneOldRuns().catch((err) => {
          console.error("[judge/claim] prune failed:", err);
        });
      }
      const checkRunsFirst = preferRunsNext;
      preferRunsNext = !preferRunsNext;
      if (checkRunsFirst) {
        const run = await claimOneRun(workerId, leaseSeconds);
        if (run) return NextResponse.json({ job: null, run }, { headers });
        const job = await claimOne(workerId, leaseSeconds);
        if (job) return NextResponse.json({ job, run: null }, { headers });
      } else {
        const job = await claimOne(workerId, leaseSeconds);
        if (job) return NextResponse.json({ job, run: null }, { headers });
        const run = await claimOneRun(workerId, leaseSeconds);
        if (run) return NextResponse.json({ job: null, run }, { headers });
      }
      if (Date.now() >= deadline) return NextResponse.json({ job: null, run: null }, { headers });
      await sleep(POLL_INTERVAL_MS);
    }
  } catch (err) {
    console.error("[judge/claim] error:", err);
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
