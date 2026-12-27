import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { logAdminAction } from "@/lib/audit";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  problemId: z.number().int().positive(),
  label: z.string().trim().regex(/^[A-Za-z0-9]{1,4}$/, "label must be 1-4 letters/digits (e.g. A, B, C1)"),
});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "คำขอต้องมาจากหน้าเว็บนี้เท่านั้น" }, { status: 403 });
  }
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "ต้องเป็นแอดมิน" }, { status: 403 });

  const contestId = Number((await ctx.params).id);
  if (!Number.isInteger(contestId) || contestId <= 0) {
    return NextResponse.json({ error: "ไม่พบรอบแข่งขัน" }, { status: 404 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { problemId, label } = parsed.data;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO contest_problems (contest_id, problem_id, label)
       VALUES ($1, $2, $3)
       ON CONFLICT (contest_id, problem_id) DO UPDATE SET label = EXCLUDED.label`,
      [contestId, problemId, label],
    );
    await logAdminAction(client, {
      actorUserId: admin.id,
      action: "contest_problem.attach",
      targetType: "contest",
      targetId: contestId,
      details: { problemId, label },
    });
    await client.query("COMMIT");
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((err as { code?: string }).code === "23503") {
      return NextResponse.json({ error: "ไม่พบรอบแข่งขันหรือข้อนี้" }, { status: 404 });
    }
    throw err;
  } finally {
    client.release();
  }
}
