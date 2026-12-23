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
    return NextResponse.json({ error: "ไม่พบการส่งนี้" }, { status: 404 });
  }

  const pool = getPool();
  const subRes = await pool.query(
    `SELECT s.id, s.user_id, s.language, s.status, s.verdict, s.score, s.max_score,
            s.time_ms, s.memory_kb, s.compile_output, s.created_at, s.finished_at,
            p.slug AS problem_slug, p.title AS problem_title
     FROM submissions s
     JOIN problems p ON p.id = s.problem_id
     WHERE s.id = $1`,
    [id],
  );
  const sub = subRes.rows[0];
  if (!sub) return NextResponse.json({ error: "ไม่พบการส่งนี้" }, { status: 404 });
  if (Number(sub.user_id) !== user.id && user.role !== "admin") {
    return NextResponse.json({ error: "ไม่พบการส่งนี้" }, { status: 404 });
  }

  const [subtasksRes, testsRes] = await Promise.all([
    pool.query(
      `SELECT sr.subtask_id, sr.passed, sr.points, st.key, st.points AS max_points
       FROM subtask_results sr
       JOIN subtasks st ON st.id = sr.subtask_id
       WHERE sr.submission_id = $1
       ORDER BY st.position, st.id`,
      [id],
    ),
    pool.query(
      `SELECT t.key, st.key AS subtask_key, tr.verdict, tr.time_ms, tr.memory_kb, tr.message
       FROM test_results tr
       JOIN tests t ON t.id = tr.test_id
       JOIN subtasks st ON st.id = t.subtask_id
       WHERE tr.submission_id = $1
       ORDER BY st.position, t.position, t.id`,
      [id],
    ),
  ]);

  return NextResponse.json(
    {
      submission: {
        id: Number(sub.id),
        language: sub.language,
        status: sub.status,
        verdict: sub.verdict,
        score: Number(sub.score),
        maxScore: Number(sub.max_score),
        timeMs: Number(sub.time_ms),
        memoryKb: Number(sub.memory_kb),
        compileOutput: sub.compile_output,
        problemSlug: sub.problem_slug,
        problemTitle: sub.problem_title,
        createdAt: sub.created_at,
        finishedAt: sub.finished_at,
      },
      subtasks: subtasksRes.rows.map((r) => ({
        subtaskId: Number(r.subtask_id),
        key: r.key as string,
        passed: r.passed as boolean,
        points: Number(r.points),
        maxPoints: Number(r.max_points),
      })),
      tests: testsRes.rows.map((r) => ({
        key: r.key as string,
        subtaskKey: r.subtask_key as string,
        verdict: r.verdict as string,
        timeMs: Number(r.time_ms),
        memoryKb: Number(r.memory_kb),
        message: r.message as string | null,
      })),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
