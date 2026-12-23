import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_PENDING_SUBMISSIONS, SUBMISSION_COOLDOWN_MS, LANGUAGES } from "@npc/shared";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  problemId: z.number().int().positive(),
  language: z.string().min(1).max(32),
  source: z.string().min(1).max(100_000),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบก่อน" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "ข้อมูลการส่งไม่ถูกต้อง (โค้ดต้องไม่ว่างและไม่เกิน 100,000 ตัวอักษร)" },
      { status: 400 },
    );
  }
  const { problemId, language, source } = parsed.data;

  if (!(LANGUAGES as readonly string[]).includes(language)) {
    return NextResponse.json(
      { error: `ยังไม่รองรับภาษานี้ (รองรับ: ${LANGUAGES.join(", ")})` },
      { status: 400 },
    );
  }

  const pool = getPool();
  const problemRes = await pool.query("SELECT id FROM problems WHERE id = $1", [problemId]);
  if (problemRes.rowCount === 0) {
    return NextResponse.json({ error: "ไม่พบข้อนี้" }, { status: 404 });
  }

  // Must be inside an active contest that contains this problem (admins may practice anytime).
  const contestRes = await pool.query<{ id: string }>(
    `SELECT c.id FROM contests c
     JOIN contest_problems cp ON cp.contest_id = c.id
     WHERE cp.problem_id = $1 AND now() >= c.start_at AND now() < c.end_at
     ORDER BY c.start_at DESC
     LIMIT 1`,
    [problemId],
  );
  const contestId = contestRes.rows[0] ? Number(contestRes.rows[0].id) : null;
  if (contestId === null && user.role !== "admin") {
    return NextResponse.json(
      { error: "ขณะนี้ไม่มีรอบแข่งขันที่เปิดให้ส่งข้อนี้" },
      { status: 403 },
    );
  }

  const pendingRes = await pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM submissions WHERE status IN ('queued', 'judging')",
  );
  if ((pendingRes.rows[0]?.n ?? 0) >= MAX_PENDING_SUBMISSIONS) {
    return NextResponse.json(
      { error: "คิวตรวจเต็มชั่วคราว กรุณาลองใหม่อีกสักครู่" },
      { status: 503 },
    );
  }

  const activeRes = await pool.query(
    `SELECT 1 FROM submissions
     WHERE user_id = $1 AND problem_id = $2 AND status IN ('queued', 'judging')
     LIMIT 1`,
    [user.id, problemId],
  );
  if ((activeRes.rowCount ?? 0) > 0) {
    return NextResponse.json(
      { error: "มีโค้ดของข้อนี้ที่กำลังรอตรวจอยู่แล้ว กรุณารอผลก่อน" },
      { status: 429 },
    );
  }

  const cooldownRes = await pool.query(
    `SELECT 1 FROM submissions
     WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2::double precision / 1000)
     LIMIT 1`,
    [user.id, SUBMISSION_COOLDOWN_MS],
  );
  if ((cooldownRes.rowCount ?? 0) > 0) {
    return NextResponse.json(
      { error: `ส่งถี่เกินไป กรุณารอ ${Math.round(SUBMISSION_COOLDOWN_MS / 1000)} วินาที` },
      { status: 429 },
    );
  }

  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO submissions (user_id, problem_id, contest_id, language, source, max_score)
       VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(SUM(points), 0)::int FROM subtasks WHERE problem_id = $2))
       RETURNING id`,
      [user.id, problemId, contestId, language, source],
    );
    return NextResponse.json({ id: Number(inserted.rows[0]!.id) }, { status: 201 });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return NextResponse.json(
        { error: "มีโค้ดของข้อนี้ที่กำลังรอตรวจอยู่แล้ว กรุณารอผลก่อน" },
        { status: 429 },
      );
    }
    throw err;
  }
}
