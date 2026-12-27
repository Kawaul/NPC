import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { CONTEST_CREATE_LOCK_ID } from "@npc/shared";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { logAdminAction } from "@/lib/audit";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase words separated by hyphens"),
  title: z.string().trim().min(1).max(200),
  startAt: z.string().min(1),
  endAt: z.string().min(1),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "คำขอต้องมาจากหน้าเว็บนี้เท่านั้น" }, { status: 403 });
  }
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "ต้องเป็นแอดมิน" }, { status: 403 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { slug, title } = parsed.data;
  const start = new Date(parsed.data.startAt);
  const end = new Date(parsed.data.endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return NextResponse.json({ error: "วันเวลาไม่ถูกต้อง" }, { status: 400 });
  }
  if (end <= start) {
    return NextResponse.json({ error: "เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม" }, { status: 400 });
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize overlap check + insert so two admins creating overlapping
    // contests at the same time cannot both pass the check.
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [CONTEST_CREATE_LOCK_ID]);

    // Overlapping contests would make the active contest ambiguous for
    // contestants (problems, submissions and scoreboard are contest-scoped).
    const overlap = await client.query<{ slug: string; title: string }>(
      `SELECT slug, title FROM contests
       WHERE start_at < $2 AND end_at > $1
       ORDER BY start_at ASC
       LIMIT 1`,
      [start, end],
    );
    if (overlap.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          error: `ช่วงเวลาซ้อนทับกับรอบ "${overlap.rows[0].title}" (${overlap.rows[0].slug}) — แต่ละรอบต้องไม่ทับซ้อนกัน`,
        },
        { status: 400 },
      );
    }

    try {
      const res = await client.query<{ id: string }>(
        `INSERT INTO contests (slug, title, start_at, end_at)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [slug, title, start, end],
      );
      const id = Number(res.rows[0]!.id);
      await logAdminAction(client, {
        actorUserId: admin.id,
        action: "contest.create",
        targetType: "contest",
        targetId: id,
        details: { slug, title, startAt: start.toISOString(), endAt: end.toISOString() },
      });
      await client.query("COMMIT");
      return NextResponse.json({ id }, { status: 201 });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      if ((err as { code?: string }).code === "23505") {
        return NextResponse.json({ error: `มีรอบแข่งขัน slug "${slug}" อยู่แล้ว` }, { status: 409 });
      }
      throw err;
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
