import { NextResponse, type NextRequest } from "next/server";
import { judgeReportSchema } from "@npc/shared";
import { getPool } from "@/lib/db";
import { isJudgeAuthorized } from "@/lib/judge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isJudgeAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const parsed = judgeReportSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid report" }, { status: 400 });
  }
  const { workerId, submissionId, result } = parsed.data;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const upd = await client.query(
      `UPDATE submissions
       SET status = 'done',
           verdict = $1,
           score = $2,
           max_score = $3,
           time_ms = $4,
           memory_kb = $5,
           compile_output = $6,
           finished_at = now(),
           lease_expires_at = NULL
       WHERE id = $7 AND status = 'judging' AND claimed_by = $8`,
      [
        result.verdict,
        result.score,
        result.maxScore,
        result.timeMs,
        result.memoryKb,
        result.compileOutput ?? null,
        submissionId,
        workerId,
      ],
    );
    if ((upd.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "submission is not being judged by this worker" },
        { status: 409 },
      );
    }

    await client.query("DELETE FROM test_results WHERE submission_id = $1", [submissionId]);
    await client.query("DELETE FROM subtask_results WHERE submission_id = $1", [submissionId]);

    for (const t of result.testResults) {
      await client.query(
        `INSERT INTO test_results (submission_id, test_id, verdict, time_ms, memory_kb, message)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [submissionId, t.testId, t.verdict, t.timeMs, t.memoryKb, t.message ?? null],
      );
    }
    for (const s of result.subtaskResults) {
      await client.query(
        `INSERT INTO subtask_results (submission_id, subtask_id, passed, points)
         VALUES ($1, $2, $3, $4)`,
        [submissionId, s.subtaskId, s.passed, s.points],
      );
    }

    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((err as { code?: string }).code === "23503") {
      return NextResponse.json(
        { error: "report references an unknown test or subtask" },
        { status: 400 },
      );
    }
    console.error("[judge/report] error:", err);
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  } finally {
    client.release();
  }
}
