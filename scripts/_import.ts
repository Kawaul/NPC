import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import { loadProblemPackage } from "@npc/problem-format";

export interface ImportResult {
  problemId: number;
  slug: string;
  subtasks: number;
  tests: number;
  destDir: string;
}

/**
 * Validate a problem package, copy its test data to <problemsDir>/<slug>/tests
 * (where the judge reads it) and upsert the metadata into Postgres.
 *
 * Re-importing a problem replaces its subtasks/tests (and their old
 * per-test results); existing submissions keep their score and verdict.
 */
export async function importProblem(
  pool: Pool,
  packageDir: string,
  problemsDir: string,
): Promise<ImportResult> {
  const loaded = await loadProblemPackage(packageDir);
  const { meta, statement, tests } = loaded;

  const destDir = path.join(problemsDir, meta.slug);
  const testsDir = path.join(destDir, "tests");
  await mkdir(testsDir, { recursive: true });
  for (const [key, { input, expected }] of Object.entries(tests)) {
    await writeFile(path.join(testsDir, `${key}.in`), input);
    await writeFile(path.join(testsDir, `${key}.out`), expected);
  }
  await writeFile(path.join(destDir, "statement.md"), statement);
  await cp(path.join(packageDir, "problem.yaml"), path.join(destDir, "problem.yaml"));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const problemRes = await client.query<{ id: string }>(
      `INSERT INTO problems (slug, title, statement_md, time_limit_ms, memory_limit_mb, checker, float_epsilon)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (slug) DO UPDATE SET
         title = EXCLUDED.title,
         statement_md = EXCLUDED.statement_md,
         time_limit_ms = EXCLUDED.time_limit_ms,
         memory_limit_mb = EXCLUDED.memory_limit_mb,
         checker = EXCLUDED.checker,
         float_epsilon = EXCLUDED.float_epsilon
       RETURNING id`,
      [
        meta.slug,
        meta.title,
        statement,
        meta.time_limit_ms,
        meta.memory_limit_mb,
        meta.checker,
        meta.checker === "float" ? (meta.float_epsilon ?? null) : null,
      ],
    );
    const problemId = Number(problemRes.rows[0]!.id);

    await client.query("DELETE FROM subtasks WHERE problem_id = $1", [problemId]);
    let testCount = 0;
    for (const [subtaskPos, st] of meta.subtasks.entries()) {
      const stRes = await client.query<{ id: string }>(
        `INSERT INTO subtasks (problem_id, key, points, position)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [problemId, st.id, st.points, subtaskPos],
      );
      const subtaskId = Number(stRes.rows[0]!.id);
      for (const [testPos, key] of st.tests.entries()) {
        await client.query(
          "INSERT INTO tests (subtask_id, key, position) VALUES ($1, $2, $3)",
          [subtaskId, key, testPos],
        );
        testCount += 1;
      }
    }
    await client.query("COMMIT");
    return {
      problemId,
      slug: meta.slug,
      subtasks: meta.subtasks.length,
      tests: testCount,
      destDir,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
