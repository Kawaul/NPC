import { redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { buildScoreboard } from "@npc/shared";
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
  label: string;
}
interface UserRow {
  id: string;
  username: string;
  display_name: string;
}
interface SubmissionRow {
  id: string;
  user_id: string;
  problem_id: string;
  score: number;
  finished_at: Date;
}

export default async function ScoreboardPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const pool = getPool();
  const contestRes = await pool.query<ContestRow>(
    `SELECT id, title, start_at, end_at FROM contests
     WHERE now() >= start_at AND now() < end_at
     ORDER BY start_at DESC LIMIT 1`,
  );
  const contest = contestRes.rows[0];
  if (!contest) {
    return (
      <>
        <h1 className="page-title">สกอร์บอร์ด</h1>
        <div className="alert alert-info">ขณะนี้ไม่มีรอบแข่งขันที่เปิดอยู่</div>
      </>
    );
  }

  const [problemsRes, usersRes] = await Promise.all([
    pool.query<ProblemRow>(
      `SELECT p.id, cp.label FROM contest_problems cp
       JOIN problems p ON p.id = cp.problem_id
       WHERE cp.contest_id = $1 ORDER BY cp.label, p.id`,
      [contest.id],
    ),
    pool.query<UserRow>(
      "SELECT id, username, display_name FROM users WHERE role = 'contestant' ORDER BY username",
    ),
  ]);
  const problems = problemsRes.rows;
  const problemIds = problems.map((p) => Number(p.id));

  const submissionsRes =
    problemIds.length === 0
      ? { rows: [] as SubmissionRow[] }
      : await pool.query<SubmissionRow>(
          `SELECT id, user_id, problem_id, score, finished_at
           FROM submissions
           WHERE status = 'done'
             AND finished_at >= $1 AND finished_at <= $2
             AND problem_id = ANY($3::bigint[])`,
          [contest.start_at, contest.end_at, problemIds],
        );

  const rows = buildScoreboard(
    usersRes.rows.map((u) => ({ id: Number(u.id), username: u.username, displayName: u.display_name })),
    problemIds,
    submissionsRes.rows.map((s) => ({
      id: Number(s.id),
      userId: Number(s.user_id),
      problemId: Number(s.problem_id),
      score: s.score,
      finishedAt: s.finished_at,
    })),
  );

  return (
    <>
      <AutoRefresh intervalMs={10000} />
      <h1 className="page-title">สกอร์บอร์ด</h1>
      <p className="page-sub">
        {contest.title} · {formatDateTime(contest.start_at)} – {formatDateTime(contest.end_at)} · อัปเดตอัตโนมัติทุก 10
        วินาที
      </p>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">#</th>
              <th>ผู้เข้าแข่งขัน</th>
              {problems.map((p) => (
                <th key={p.id} className="num">
                  {p.label}
                </th>
              ))}
              <th className="num">รวม</th>
              <th className="num">ปรับคะแนนล่าสุด</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td className="num">
                  {r.rank <= 3 && r.total > 0 ? <strong>{r.rank}</strong> : r.rank}
                </td>
                <td>
                  <strong>{r.displayName}</strong> <span className="muted small">@{r.username}</span>
                </td>
                {problemIds.map((pid) => (
                  <td key={pid} className="num" style={{ opacity: r.problemScores[pid] ? 1 : 0.4 }}>
                    {r.problemScores[pid] ?? 0}
                  </td>
                ))}
                <td className="num">
                  <strong>{r.total}</strong>
                </td>
                <td className="num small muted">{formatDateTime(r.lastImprovementAt)}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={problems.length + 4} className="muted">
                  ยังไม่มีผู้เข้าแข่งขันในระบบ
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <p className="muted small" style={{ marginTop: 14 }}>
        กติกา: คิดคะแนนดีที่สุดต่อข้อ รวมทุกข้อ ผู้ที่มีคะแนนรวมเท่ากันจะเรียงตามเวลาที่ทำคะแนนรวมเพิ่มขึ้นครั้งล่าสุด (เร็ว
        กว่าได้อันดับดีกว่า) หากเท่ากันทุกประการจะได้อันดับร่วมกัน
      </p>
    </>
  );
}
