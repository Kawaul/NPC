import { parseArgs } from "node:util";
import { createPool } from "./_env";

/**
 * Privacy cleanup after an event: blank out stored source code / trial-run I/O
 * for finished work older than N days while keeping scores, verdicts and test
 * results intact. Dry-run by default; pass --apply to actually scrub rows.
 *
 *   npm run db:purge-source -- --days 30
 *   npm run db:purge-source -- --days 30 --apply
 */
const { values } = parseArgs({
  options: {
    days: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});

const days = Number(values.days);
if (!Number.isInteger(days) || days < 1) {
  console.error("Usage: npm run db:purge-source -- --days <positive integer> [--apply]");
  process.exit(1);
}
const apply = values.apply === true;

const pool = createPool();
try {
  if (!apply) {
    const [subs, runs, sessions] = await Promise.all([
      pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM submissions
         WHERE status IN ('done', 'error')
           AND (source <> '' OR compile_output IS NOT NULL)
           AND COALESCE(finished_at, created_at) < now() - make_interval(days => $1)`,
        [days],
      ),
      pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM code_runs
         WHERE status IN ('done', 'error')
           AND (source <> '' OR input <> '' OR stdout <> '' OR stderr <> '')
           AND COALESCE(finished_at, created_at) < now() - make_interval(days => $1)`,
        [days],
      ),
      pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM sessions WHERE expires_at < now()",
      ),
    ]);
    console.log(
      `Dry run (add --apply to scrub): ${subs.rows[0]!.n} submissions, ${runs.rows[0]!.n} trial runs older than ${days} days; ${sessions.rows[0]!.n} expired sessions.`,
    );
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const subs = await client.query(
        `UPDATE submissions
         SET source = '', compile_output = NULL
         WHERE status IN ('done', 'error')
           AND (source <> '' OR compile_output IS NOT NULL)
           AND COALESCE(finished_at, created_at) < now() - make_interval(days => $1)`,
        [days],
      );
      const runs = await client.query(
        `UPDATE code_runs
         SET source = '', input = '', stdout = '', stderr = '',
             compile_output = NULL, error_message = NULL
         WHERE status IN ('done', 'error')
           AND COALESCE(finished_at, created_at) < now() - make_interval(days => $1)`,
        [days],
      );
      const sessions = await client.query("DELETE FROM sessions WHERE expires_at < now()");
      await client.query("COMMIT");
      console.log(
        `Scrubbed ${subs.rowCount ?? 0} submissions and ${runs.rowCount ?? 0} trial runs older than ${days} days; deleted ${sessions.rowCount ?? 0} expired sessions.`,
      );
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
