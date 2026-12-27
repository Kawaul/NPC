import type { Pool } from "pg";

export interface ActiveContestInfo {
  id: number;
  label: string | null;
}

/**
 * Find the currently open contest (most recently started, matching /problems
 * and /scoreboard) if it contains the given problem; otherwise null.
 * New contests cannot overlap, but if legacy data overlaps this stays
 * consistent with the rest of the UI.
 */
export async function findActiveContestForProblem(
  pool: Pool,
  problemId: number,
): Promise<ActiveContestInfo | null> {
  const res = await pool.query<{ id: string; label: string | null }>(
    // Mirror the active contest picked by /problems and /scoreboard so legacy
    // overlapping contests can never expose problems outside the current one.
    `SELECT c.id, cp.label
     FROM contests c
     JOIN contest_problems cp ON cp.contest_id = c.id
     WHERE c.id = (
       SELECT id FROM contests
       WHERE now() >= start_at AND now() < end_at
       ORDER BY start_at DESC, id DESC
       LIMIT 1
     )
       AND cp.problem_id = $1`,
    [problemId],
  );
  const row = res.rows[0];
  return row ? { id: Number(row.id), label: row.label ?? null } : null;
}
