import { NextResponse, type NextRequest } from "next/server";
import { judgeHeartbeatSchema } from "@npc/shared";
import { getPool } from "@/lib/db";
import { isJudgeAuthorized } from "@/lib/judge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isJudgeAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const parsed = judgeHeartbeatSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }
  const { workerId, submissionId, runId, leaseSeconds } = parsed.data;
  const pool = getPool();

  if (runId !== undefined) {
    const res = await pool.query(
      `UPDATE code_runs
       SET lease_expires_at = now() + make_interval(secs => $1::double precision)
       WHERE id = $2 AND status = 'running' AND claimed_by = $3`,
      [leaseSeconds, runId, workerId],
    );
    return NextResponse.json({ ok: (res.rowCount ?? 0) > 0 });
  }

  const res = await pool.query(
    `UPDATE submissions
     SET lease_expires_at = now() + make_interval(secs => $1::double precision)
     WHERE id = $2 AND status = 'judging' AND claimed_by = $3`,
    [leaseSeconds, submissionId, workerId],
  );
  return NextResponse.json({ ok: (res.rowCount ?? 0) > 0 });
}
