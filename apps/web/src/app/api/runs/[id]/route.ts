import { NextResponse, type NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบก่อน" }, { status: 401 });

  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "ไม่พบการทดสอบนี้" }, { status: 404 });
  }

  const res = await getPool().query(
    `SELECT id, user_id, status, verdict, stdout, stderr, time_ms, memory_kb,
            compile_output, error_message
     FROM code_runs WHERE id = $1`,
    [id],
  );
  const row = res.rows[0];
  if (!row) return NextResponse.json({ error: "ไม่พบการทดสอบนี้" }, { status: 404 });
  if (Number(row.user_id) !== user.id && user.role !== "admin") {
    return NextResponse.json({ error: "ไม่พบการทดสอบนี้" }, { status: 404 });
  }

  const done = row.status === "done";
  return NextResponse.json(
    {
      id: Number(row.id),
      status: row.status as string,
      errorMessage: (row.error_message as string | null) ?? null,
      result: done
        ? {
            verdict: row.verdict as string,
            stdout: (row.stdout as string) ?? "",
            stderr: (row.stderr as string) ?? "",
            timeMs: Number(row.time_ms) || 0,
            memoryKb: Number(row.memory_kb) || 0,
            compileOutput: (row.compile_output as string | null) ?? null,
          }
        : null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
