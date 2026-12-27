import { NextResponse, type NextRequest } from "next/server";
import { judgeRunReportSchema } from "@npc/shared";
import { getPool } from "@/lib/db";
import { isJudgeAuthorized } from "@/lib/judge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isJudgeAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const parsed = judgeRunReportSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid report" }, { status: 400 });
  }
  const { workerId, runId, result } = parsed.data;

  const upd = await getPool().query(
    `UPDATE code_runs
     SET status = 'done',
         verdict = $1,
         stdout = $2,
         stderr = $3,
         time_ms = $4,
         memory_kb = $5,
         compile_output = $6,
         error_message = NULL,
         finished_at = now(),
         lease_expires_at = NULL
     WHERE id = $7 AND status = 'running' AND claimed_by = $8`,
    [
      result.verdict,
      result.stdout,
      result.stderr,
      result.timeMs,
      result.memoryKb,
      result.compileOutput ?? null,
      runId,
      workerId,
    ],
  );
  if ((upd.rowCount ?? 0) === 0) {
    return NextResponse.json(
      { error: "trial run is not being executed by this worker" },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
