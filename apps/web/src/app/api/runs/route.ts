import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  LANGUAGES,
  MAX_ACTIVE_RUNS_PER_USER,
  MAX_PENDING_RUNS,
  MAX_RUN_INPUT_LENGTH,
  MAX_SOURCE_LENGTH,
  PROBLEM_IMPORT_LOCK_SEED,
  RUN_COOLDOWN_MS,
  RUN_LOCK_NAMESPACE,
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
  input: z.string().max(MAX_RUN_INPUT_LENGTH).default(""),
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
      `ข้อมูลทดสอบไม่ถูกต้อง (โค้ดต้องไม่ว่างและไม่เกิน ${MAX_SOURCE_LENGTH.toLocaleString()} ตัวอักษร, อินพุตไม่เกิน ${MAX_RUN_INPUT_LENGTH.toLocaleString()} ตัวอักษร)`,
      400,
    );
  }
  const { problemId, language, source, input } = parsed.data;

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

  // Same participation rule as submissions: active contest containing this
  // problem, or admin practicing anytime.
  const activeContest = await findActiveContestForProblem(pool, problemId);
  if (!activeContest && user.role !== "admin") {
    return reject("ขณะนี้ไม่มีรอบแข่งขันที่เปิดให้ทดสอบข้อนี้", 403);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1::int, $2::int)", [
      RUN_LOCK_NAMESPACE,
      user.id,
    ]);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, $2))", [
      problem.slug,
      PROBLEM_IMPORT_LOCK_SEED,
    ]);

    const pendingRes = await client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM code_runs WHERE status IN ('queued', 'running')",
    );
    if ((pendingRes.rows[0]?.n ?? 0) >= MAX_PENDING_RUNS) {
      await client.query("ROLLBACK");
      return reject("คิวทดสอบเต็มชั่วคราว กรุณาลองใหม่อีกสักครู่", 503);
    }

    const activeRes = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM code_runs
       WHERE user_id = $1 AND status IN ('queued', 'running')`,
      [user.id],
    );
    if ((activeRes.rows[0]?.n ?? 0) >= MAX_ACTIVE_RUNS_PER_USER) {
      await client.query("ROLLBACK");
      return reject("มีการทดสอบที่ยังไม่เสร็จอยู่ กรุณารอผลก่อนแล้วค่อยทดสอบใหม่", 429);
    }

    const cooldownRes = await client.query(
      `SELECT 1 FROM code_runs
       WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2::double precision / 1000)
       LIMIT 1`,
      [user.id, RUN_COOLDOWN_MS],
    );
    if ((cooldownRes.rowCount ?? 0) > 0) {
      await client.query("ROLLBACK");
      return reject("ทดสอบถี่เกินไป กรุณารอสักครู่", 429);
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO code_runs (user_id, problem_id, language, source, input)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [user.id, problemId, language, source, input],
    );
    await client.query("COMMIT");
    return NextResponse.json({ id: Number(inserted.rows[0]!.id) }, { status: 201 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
