import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { formatDateTime, formatMemory, formatMs } from "@/lib/format";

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
     ORDER BY start_at DESC, id DESC LIMIT 1`,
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
                WHERE s.user_id = $2 AND s.problem_id = p.id
                  AND s.status = 'done' AND s.contest_id = $1) AS best_score
       FROM contest_problems cp
       JOIN problems p ON p.id = cp.problem_id
       WHERE cp.contest_id = $1
       ORDER BY cp.label, p.id`,
      [contest.id, user.id],
    );
    problems = res.rows;
  } else if (user.role === "admin") {
    const res = await pool.query<ProblemRow>(
      `SELECT p.id, p.slug, p.title,
              NULL::text AS label,
              p.time_limit_ms, p.memory_limit_mb,
              COALESCE((SELECT SUM(st.points)::int FROM subtasks st WHERE st.problem_id = p.id), 0) AS max_score,
              (SELECT count(*)::int FROM subtasks st WHERE st.problem_id = p.id) AS subtask_count,
              (SELECT count(*)::int FROM tests t
                 JOIN subtasks st ON st.id = t.subtask_id
                WHERE st.problem_id = p.id) AS test_count,
              (SELECT MAX(s.score)::int FROM submissions s
                WHERE s.user_id = $1 AND s.problem_id = p.id AND s.status = 'done') AS best_score
       FROM problems p
       ORDER BY p.slug`,
      [user.id],
    );
    problems = res.rows;
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">โจทย์</h1>
          {contest ? (
            <p className="page-sub">
              <span className="contest-name">{contest.title}</span> · {formatDateTime(contest.start_at)} –{" "}
              {formatDateTime(contest.end_at)}
            </p>
          ) : (
            <p className="page-sub">
              {user.role === "admin"
                ? "โหมดแอดมิน · ไม่มีรอบแข่งขันที่เปิดอยู่ (ดูและทดสอบทุกข้อได้)"
                : "ขณะนี้ไม่มีรอบแข่งขันที่เปิดอยู่"}
            </p>
          )}
        </div>
        {contest ? (
          <span className="status-tag status-tag-open">
            <span className="status-dot" aria-hidden="true" />
            กำลังเปิดรอบ
          </span>
        ) : null}
      </div>

      {contest && problems.length === 0 ? (
        <div className="empty-state">
          <strong>ยังไม่มีโจทย์ในรอบแข่งขันนี้</strong>
          <p style={{ margin: 0 }}>ผู้จัดงานยังไม่ได้ผูกโจทย์เข้ากับรอบนี้</p>
        </div>
      ) : problems.length > 0 ? (
        <div className="problem-list">
          <div className="problem-list-head" aria-hidden="true">
            <span>ข้อ</span>
            <span>โจทย์</span>
            <span>ข้อจำกัด</span>
            <span>คะแนนที่ดีที่สุด</span>
          </div>
          {problems.map((p) => {
            const pct =
              p.max_score > 0 && p.best_score !== null
                ? Math.max(0, Math.min(100, Math.round((p.best_score / p.max_score) * 100)))
                : 0;
            return (
              <Link key={p.id} href={`/problems/${p.slug}`} className="problem-row">
                <span className="label-badge">{p.label ?? "—"}</span>
                <span className="problem-main">
                  <span className="title">{p.title}</span>
                  <span className="problem-slug">{p.slug}</span>
                </span>
                <span className="problem-meta">
                  <span>{p.subtask_count} subtask</span>
                  <span>{p.test_count} เทสต์</span>
                  <span>{formatMs(p.time_limit_ms)}</span>
                  <span>{formatMemory(p.memory_limit_mb * 1024)}</span>
                </span>
                <span className="problem-score">
                  {p.best_score !== null ? (
                    <>
                      <span className="score-value">
                        {p.best_score}
                        <span className="score-max">/{p.max_score}</span>
                      </span>
                      <span className="score-bar" aria-hidden="true">
                        <span style={{ width: `${pct}%` }} />
                      </span>
                    </>
                  ) : (
                    <span className="score-none">ยังไม่เคยส่ง</span>
                  )}
                </span>
              </Link>
            );
          })}
        </div>
      ) : user.role === "admin" ? (
        <div className="empty-state">
          <strong>ยังไม่มีโจทย์ในระบบ</strong>
          <p style={{ margin: "6px 0 0" }}>
            นำเข้าโจทย์ด้วย <code>npm run import-problem -- &lt;โฟลเดอร์โจทย์&gt;</code>
          </p>
        </div>
      ) : (
        <div className="empty-state">
          <strong>ขณะนี้ไม่มีรอบแข่งขันที่เปิดอยู่</strong>
          <p style={{ margin: "6px 0 0" }}>กลับมาใหม่เมื่อรอบแข่งขันเริ่มต้น</p>
        </div>
      )}
    </>
  );
}
