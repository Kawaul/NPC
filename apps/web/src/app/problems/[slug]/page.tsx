import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ReactMarkdown from "react-markdown";
import { SubmitForm } from "@/components/SubmitForm";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { formatDateTime, formatMemory, formatMs } from "@/lib/format";

export const dynamic = "force-dynamic";

interface ProblemRow {
  id: string;
  slug: string;
  title: string;
  statement_md: string;
  time_limit_ms: number;
  memory_limit_mb: number;
  checker: string;
}

interface SubtaskRow {
  id: string;
  key: string;
  points: number;
  test_count: number;
}

interface SubmissionRow {
  id: string;
  status: string;
  verdict: string | null;
  score: number;
  max_score: number;
  time_ms: number;
  created_at: Date;
}

export default async function ProblemPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { slug } = await params;
  const pool = getPool();
  const problemRes = await pool.query<ProblemRow>(
    `SELECT id, slug, title, statement_md, time_limit_ms, memory_limit_mb, checker
     FROM problems WHERE slug = $1`,
    [slug],
  );
  const problem = problemRes.rows[0];
  if (!problem) notFound();

  const activeRes = await pool.query(
    `SELECT c.id, cp.label
     FROM contests c
     JOIN contest_problems cp ON cp.contest_id = c.id
     WHERE cp.problem_id = $1 AND now() >= c.start_at AND now() < c.end_at
     ORDER BY c.start_at DESC LIMIT 1`,
    [problem.id],
  );
  const active = activeRes.rows[0] as { id: string; label: string } | undefined;
  const canSubmit = Boolean(active) || user.role === "admin";

  const [subtasksRes, submissionsRes] = await Promise.all([
    pool.query<SubtaskRow>(
      `SELECT st.id, st.key, st.points,
              (SELECT count(*)::int FROM tests t WHERE t.subtask_id = st.id) AS test_count
       FROM subtasks st WHERE st.problem_id = $1 ORDER BY st.position, st.id`,
      [problem.id],
    ),
    pool.query<SubmissionRow>(
      `SELECT id, status, verdict, score, max_score, time_ms, created_at
       FROM submissions
       WHERE user_id = $1 AND problem_id = $2
       ORDER BY created_at DESC LIMIT 8`,
      [user.id, problem.id],
    ),
  ]);
  const maxScore = subtasksRes.rows.reduce((sum, st) => sum + st.points, 0);

  return (
    <>
      <div className="between" style={{ marginBottom: 18 }}>
        <div>
          <h1 className="page-title">
            {active ? <span className="label-badge">{active.label}</span> : null} {problem.title}
          </h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            {problem.slug} · เวลาจำกัด {formatMs(problem.time_limit_ms)} · หน่วยความจำจำกัด{" "}
            {formatMemory(problem.memory_limit_mb * 1024)} · checker {problem.checker} · คะแนนเต็ม{" "}
            {maxScore}
          </p>
        </div>
        <Link href="/problems" className="btn btn-ghost">
          กลับไปหน้ารวมโจทย์
        </Link>
      </div>

      <div className="two-col">
        <div className="stack" style={{ gap: 16 }}>
          <article className="card markdown">
            <ReactMarkdown>{problem.statement_md}</ReactMarkdown>
          </article>

          <div className="card">
            <h2>การให้คะแนน</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Subtask</th>
                    <th className="num">คะแนน</th>
                    <th className="num">จำนวนเทสต์</th>
                  </tr>
                </thead>
                <tbody>
                  {subtasksRes.rows.map((st) => (
                    <tr key={st.id}>
                      <td className="mono">{st.key}</td>
                      <td className="num">{st.points}</td>
                      <td className="num">{st.test_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small" style={{ marginBottom: 0 }}>
              ผ่านทุกเทสต์ใน subtask จึงจะได้คะแนนของ subtask นั้น
            </p>
          </div>

          <div className="card">
            <h2>การส่งล่าสุดของคุณ</h2>
            {submissionsRes.rows.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                ยังไม่มีการส่ง
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>สถานะ / ผล</th>
                      <th className="num">คะแนน</th>
                      <th className="num">เวลา</th>
                      <th>ส่งเมื่อ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {submissionsRes.rows.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <Link href={`/submissions/${s.id}`}>#{s.id}</Link>
                        </td>
                        <td>
                          {s.verdict ? (
                            <span className={`badge badge-${s.verdict}`}>{s.verdict}</span>
                          ) : (
                            <span className={`badge badge-${s.status}`}>{s.status}</span>
                          )}
                        </td>
                        <td className="num">
                          {s.score} / {s.max_score}
                        </td>
                        <td className="num">{formatMs(s.time_ms)}</td>
                        <td className="small muted">{formatDateTime(s.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          {canSubmit ? (
            <SubmitForm problemId={Number(problem.id)} languages={["python3"]} />
          ) : (
            <div className="alert alert-info">
              ขณะนี้ไม่มีรอบแข่งขันที่เปิดให้ส่งข้อนี้ (ยังอ่านโจทย์ได้ แต่ส่งคำตอบไม่ได้)
            </div>
          )}
        </div>
      </div>
    </>
  );
}
