import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

interface ContestRow {
  id: string;
  title: string;
  start_at: Date;
  end_at: Date;
}

interface ProblemRow {
  id: string;
  slug: string;
  title: string;
  label: string | null;
  time_limit_ms: number;
  memory_limit_mb: number;
  max_score: number;
  subtask_count: number;
  test_count: number;
  best_score: number | null;
}

export default async function ProblemsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const pool = getPool();
  const contestRes = await pool.query<ContestRow>(
    `SELECT id, title, start_at, end_at FROM contests
     WHERE now() >= start_at AND now() < end_at
     ORDER BY start_at DESC LIMIT 1`,
  );
  const contest = contestRes.rows[0] ?? null;

  let problems: ProblemRow[] = [];
  if (contest) {
    const res = await pool.query<ProblemRow>(
      `SELECT p.id, p.slug, p.title,
              cp.label,
              p.time_limit_ms, p.memory_limit_mb,
              COALESCE((SELECT SUM(st.points)::int FROM subtasks st WHERE st.problem_id = p.id), 0) AS max_score,
              (SELECT count(*)::int FROM subtasks st WHERE st.problem_id = p.id) AS subtask_count,
              (SELECT count(*)::int FROM tests t
                 JOIN subtasks st ON st.id = t.subtask_id
                WHERE st.problem_id = p.id) AS test_count,
              (SELECT MAX(s.score)::int FROM submissions s
                WHERE s.user_id = $2 AND s.problem_id = p.id AND s.status = 'done') AS best_score
       FROM contest_problems cp
       JOIN problems p ON p.id = cp.problem_id
       WHERE cp.contest_id = $1
       ORDER BY cp.label, p.id`,
      [contest.id, user.id],
    );
    problems = res.rows;
  }

  return (
    <>
      <h1 className="page-title">โจทย์</h1>
      {contest ? (
        <p className="page-sub">
          {contest.title} · {formatDateTime(contest.start_at)} – {formatDateTime(contest.end_at)}
        </p>
      ) : (
        <p className="page-sub">ขณะนี้ไม่มีรอบแข่งขันที่เปิดอยู่</p>
      )}

      {contest ? (
        <div className="stack">
          {problems.map((p) => (
            <Link key={p.id} href={`/problems/${p.slug}`} className="problem-row">
              <span className="label-badge">{p.label ?? "?"}</span>
              <span className="title">{p.title}</span>
              <span className="meta">
                {p.subtask_count} subtask · {p.test_count} เทสต์ · {p.time_limit_ms} ms ·{" "}
                {p.memory_limit_mb} MB
                <br />
                {p.best_score !== null ? (
                  <span className="score">
                    คะแนนที่ดีที่สุด {p.best_score} / {p.max_score}
                  </span>
                ) : (
                  <span>ยังไม่เคยส่ง</span>
                )}
              </span>
            </Link>
          ))}
          {problems.length === 0 ? (
            <div className="alert alert-info">ยังไม่มีโจทย์ในรอบแข่งขันนี้</div>
          ) : null}
        </div>
      ) : user.role === "admin" ? (
        <div className="alert alert-info">
          แอดมินสามารถดูข้อทั้งหมดได้ที่หน้า <Link href="/admin">จัดการ</Link> และส่งคำตอบได้ตลอดเวลา
        </div>
      ) : null}
    </>
  );
}
