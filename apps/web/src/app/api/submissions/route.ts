import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  LANGUAGES,
  MAX_PENDING_SUBMISSIONS,
  MAX_SOURCE_LENGTH,
  PROBLEM_IMPORT_LOCK_SEED,
  SUBMISSION_COOLDOWN_MS,
  SUBMISSION_LOCK_NAMESPACE,
} from "@npc/shared";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { findActiveContestForProblem } from "@/lib/problem-access";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  problemId: z.number().int().positive(),
  language: z.string().min(1).max(32),
  source: z.string().min(1).max(MAX_SOURCE_LENGTH),
});

function reject(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return reject("คำขอต้องมาจากหน้าเว็บนี้เท่านั้น", 403);
  }
  const user = await getSessionUser();
  if (!user) return reject("กรุณาเข้าสู่ระบบก่อน", 401);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return reject(
      `ข้อมูลการส่งไม่ถูกต้อง (โค้ดต้องไม่ว่างและไม่เกิน ${MAX_SOURCE_LENGTH.toLocaleString()} ตัวอักษร)`,
      400,
    );
  }
  const { problemId, language, source } = parsed.data;

  if (!(LANGUAGES as readonly string[]).includes(language)) {
    return reject(`ยังไม่รองรับภาษานี้ (รองรับ: ${LANGUAGES.join(", ")})`, 400);
  }

  const pool = getPool();
  const problemRes = await pool.query<{ id: string; slug: string; languages: string[] }>(
    "SELECT id, slug, languages FROM problems WHERE id = $1",
    [problemId],
  );
  const problem = problemRes.rows[0];
  if (!problem) return reject("ไม่พบข้อนี้", 404);

  const allowedLanguages = Array.isArray(problem.languages) ? problem.languages : [];
  if (!allowedLanguages.includes(language)) {
    return reject(
      `ข้อนี้ไม่รองรับภาษานี้ (รองรับ: ${allowedLanguages.join(", ") || "ไม่มี"})`,
      400,
    );
  }

  // Must be inside an active contest that contains this problem (admins may practice anytime).
  const activeContest = await findActiveContestForProblem(pool, problemId);
  if (!activeContest && user.role !== "admin") {
    return reject("ขณะนี้ไม่มีรอบแข่งขันที่เปิดให้ส่งข้อนี้", 403);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize submissions by the same user so concurrent requests cannot
    // slip past the cooldown / one-active check.
    await client.query("SELECT pg_advisory_xact_lock($1::int, $2::int)", [
      SUBMISSION_LOCK_NAMESPACE,
      user.id,
    ]);
    // Serialize with re-imports of this problem (files + subtasks/tests).
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, $2))", [
      problem.slug,
      PROBLEM_IMPORT_LOCK_SEED,
    ]);

    const pendingRes = await client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM submissions WHERE status IN ('queued', 'judging')",
    );
    if ((pendingRes.rows[0]?.n ?? 0) >= MAX_PENDING_SUBMISSIONS) {
      await client.query("ROLLBACK");
      return reject("คิวตรวจเต็มชั่วคราว กรุณาลองใหม่อีกสักครู่", 503);
    }

    const activeRes = await client.query(
      `SELECT 1 FROM submissions
       WHERE user_id = $1 AND problem_id = $2 AND status IN ('queued', 'judging')
       LIMIT 1`,
      [user.id, problemId],
    );
    if ((activeRes.rowCount ?? 0) > 0) {
      await client.query("ROLLBACK");
      return reject("มีโค้ดของข้อนี้ที่กำลังรอตรวจอยู่แล้ว กรุณารอผลก่อน", 429);
    }

    const cooldownRes = await client.query(
      `SELECT 1 FROM submissions
       WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2::double precision / 1000)
       LIMIT 1`,
      [user.id, SUBMISSION_COOLDOWN_MS],
    );
    if ((cooldownRes.rowCount ?? 0) > 0) {
      await client.query("ROLLBACK");
      return reject(`ส่งถี่เกินไป กรุณารอ ${Math.round(SUBMISSION_COOLDOWN_MS / 1000)} วินาที`, 429);
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO submissions (user_id, problem_id, contest_id, language, source, max_score)
       VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(SUM(points), 0)::int FROM subtasks WHERE problem_id = $2))
       RETURNING id`,
      [user.id, problemId, activeContest?.id ?? null, language, source],
    );
    await client.query("COMMIT");
    return NextResponse.json({ id: Number(inserted.rows[0]!.id) }, { status: 201 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((err as { code?: string }).code === "23505") {
      return reject("มีโค้ดของข้อนี้ที่กำลังรอตรวจอยู่แล้ว กรุณารอผลก่อน", 429);
    }
    throw err;
  } finally {
    client.release();
  }
}
