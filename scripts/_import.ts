import { randomBytes } from "node:crypto";
import { cp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import { PROBLEM_IMPORT_LOCK_SEED } from "@npc/shared";
import { loadProblemPackage } from "@npc/problem-format";

export interface ImportResult {
  problemId: number;
  slug: string;
  subtasks: number;
  tests: number;
  destDir: string;
}

interface ExistingSubtaskRow {
  id: string;
  key: string;
}

interface ExistingTestRow {
  id: string;
  key: string;
}

const ACTIVE_SUBMISSIONS_MSG =
  "has submissions queued or being judged; wait until the queue is empty before re-importing";

async function activeSubmissionCount(client: {
  query: Pool["query"];
}, problemIdOrSlug: { problemId: number } | { slug: string }): Promise<number> {
  const res =
    "problemId" in problemIdOrSlug
      ? await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM submissions
           WHERE problem_id = $1 AND status IN ('queued', 'judging')`,
          [problemIdOrSlug.problemId],
        )
      : await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM submissions s
           JOIN problems p ON p.id = s.problem_id
           WHERE p.slug = $1 AND s.status IN ('queued', 'judging')`,
          [problemIdOrSlug.slug],
        );
  return res.rows[0]?.n ?? 0;
}

/**
 * Validate a problem package, copy its test data to <problemsDir>/<slug>/tests
 * (where the judge reads it) and upsert the metadata into Postgres.
 *
 * Re-importing updates subtasks/tests in place by key: retained rows keep
 * their IDs, so existing per-test/subtask results and completed submissions
 * stay readable. Rows removed from the package are deleted (cascade removes
 * only their results). The import holds the same per-problem advisory lock
 * used when queueing submissions/runs and is refused while submissions for
 * the problem are queued or being judged, so files and DB metadata cannot
 * change under an in-flight judge job.
 */
export async function importProblem(
  pool: Pool,
  packageDir: string,
  problemsDir: string,
): Promise<ImportResult> {
  const loaded = await loadProblemPackage(packageDir);
  const { meta, statement, tests } = loaded;

  const destDir = path.join(problemsDir, meta.slug);
  const suffix = `${process.pid}-${randomBytes(6).toString("hex")}`;
  // Same filesystem as destDir so the directory renames below are atomic.
  const stagingDir = path.join(problemsDir, `.import-${meta.slug}-${suffix}`);
  const backupDir = path.join(problemsDir, `.backup-${meta.slug}-${suffix}`);

  let movedOld = false;
  let movedNew = false;
  let committed = false;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize with submit/run creation for this problem (shared lock key).
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, $2))", [
      meta.slug,
      PROBLEM_IMPORT_LOCK_SEED,
    ]);
    if ((await activeSubmissionCount(client, { slug: meta.slug })) > 0) {
      throw new Error(`problem "${meta.slug}" ${ACTIVE_SUBMISSIONS_MSG}`);
    }

    // Build the complete replacement directory and only then swap it into
    // place. A failed DB transaction leaves the previous test files intact.
    const stagedTestsDir = path.join(stagingDir, "tests");
    await mkdir(stagedTestsDir, { recursive: true });
    for (const [key, { input, expected }] of Object.entries(tests)) {
      await writeFile(path.join(stagedTestsDir, `${key}.in`), input);
      await writeFile(path.join(stagedTestsDir, `${key}.out`), expected);
    }
    await writeFile(path.join(stagingDir, "statement.md"), statement);
    await cp(path.join(packageDir, "problem.yaml"), path.join(stagingDir, "problem.yaml"));

    const problemRes = await client.query<{ id: string }>(
      `INSERT INTO problems
         (slug, title, statement_md, time_limit_ms, memory_limit_mb, checker, float_epsilon, languages)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (slug) DO UPDATE SET
         title = EXCLUDED.title,
         statement_md = EXCLUDED.statement_md,
         time_limit_ms = EXCLUDED.time_limit_ms,
         memory_limit_mb = EXCLUDED.memory_limit_mb,
         checker = EXCLUDED.checker,
         float_epsilon = EXCLUDED.float_epsilon,
         languages = EXCLUDED.languages
       RETURNING id`,
      [
        meta.slug,
        meta.title,
        statement,
        meta.time_limit_ms,
        meta.memory_limit_mb,
        meta.checker,
        meta.checker === "float" ? (meta.float_epsilon ?? null) : null,
        meta.languages,
      ],
    );
    const problemId = Number(problemRes.rows[0]!.id);

    const [existingSubtasksRes, existingTestsRes] = await Promise.all([
      client.query<ExistingSubtaskRow>(
        "SELECT id, key FROM subtasks WHERE problem_id = $1",
        [problemId],
      ),
      client.query<ExistingTestRow>(
        `SELECT t.id, t.key FROM tests t
         JOIN subtasks st ON st.id = t.subtask_id
         WHERE st.problem_id = $1`,
        [problemId],
      ),
    ]);
    const subtaskIdByKey = new Map(existingSubtasksRes.rows.map((s) => [s.key, Number(s.id)]));
    const testIdByKey = new Map(existingTestsRes.rows.map((t) => [t.key, Number(t.id)]));

    const keptSubtaskIds = new Set<number>();
    const keptTestIds = new Set<number>();
    let testCount = 0;

    for (const [subtaskPos, st] of meta.subtasks.entries()) {
      let subtaskId = subtaskIdByKey.get(st.id);
      if (subtaskId === undefined) {
        const stRes = await client.query<{ id: string }>(
          `INSERT INTO subtasks (problem_id, key, points, position)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [problemId, st.id, st.points, subtaskPos],
        );
        subtaskId = Number(stRes.rows[0]!.id);
      } else {
        await client.query(
          "UPDATE subtasks SET points = $1, position = $2 WHERE id = $3",
          [st.points, subtaskPos, subtaskId],
        );
      }
      keptSubtaskIds.add(subtaskId);

      for (const [testPos, key] of st.tests.entries()) {
        let testId = testIdByKey.get(key);
        if (testId === undefined) {
          const testRes = await client.query<{ id: string }>(
            "INSERT INTO tests (subtask_id, key, position) VALUES ($1, $2, $3) RETURNING id",
            [subtaskId, key, testPos],
          );
          testId = Number(testRes.rows[0]!.id);
        } else {
          await client.query(
            "UPDATE tests SET subtask_id = $1, position = $2 WHERE id = $3",
            [subtaskId, testPos, testId],
          );
        }
        keptTestIds.add(testId);
        testCount += 1;
      }
    }

    const obsoleteTestIds = existingTestsRes.rows
      .map((t) => Number(t.id))
      .filter((id) => !keptTestIds.has(id));
    if (obsoleteTestIds.length > 0) {
      await client.query("DELETE FROM tests WHERE id = ANY($1::bigint[])", [obsoleteTestIds]);
    }
    const obsoleteSubtaskIds = existingSubtasksRes.rows
      .map((s) => Number(s.id))
      .filter((id) => !keptSubtaskIds.has(id));
    if (obsoleteSubtaskIds.length > 0) {
      await client.query("DELETE FROM subtasks WHERE id = ANY($1::bigint[])", [obsoleteSubtaskIds]);
    }

    // All DB rows are valid at this point. Swap the staged directory into
    // place just before COMMIT (no submissions may be active for this
    // problem under the advisory lock), and roll the files back if COMMIT
    // fails. This keeps test files and metadata in sync much more tightly
    // than overwriting files before the transaction commits.
    try {
      await rename(destDir, backupDir);
      movedOld = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    await rename(stagingDir, destDir);
    movedNew = true;
    await client.query("COMMIT");
    committed = true;

    return {
      problemId,
      slug: meta.slug,
      subtasks: meta.subtasks.length,
      tests: testCount,
      destDir,
    };
  } catch (err) {
    if (!committed) {
      if (movedNew) {
        await rename(destDir, stagingDir).catch((restoreErr) => {
          console.error("[import] failed to move new directory back to staging:", restoreErr);
        });
      }
      if (movedOld) {
        await rename(backupDir, destDir).catch((restoreErr) => {
          console.error("[import] failed to restore previous problem directory:", restoreErr);
        });
      }
    }
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    if (committed && movedOld) {
      await rm(backupDir, { recursive: true, force: true }).catch((rmErr) => {
        console.error("[import] failed to remove old problem directory backup:", rmErr);
      });
    }
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    client.release();
  }
}
