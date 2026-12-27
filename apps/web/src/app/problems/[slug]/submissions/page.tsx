import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ProblemSidebar } from "@/components/ProblemSidebar";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { formatDateTime, formatMemory, formatMs } from "@/lib/format";
import { findActiveContestForProblem } from "@/lib/problem-access";

export const dynamic = "force-dynamic";

interface ProblemRow {
  id: string;
  slug: string;
  title: string;
  time_limit_ms: number;
  memory_limit_mb: number;
  languages: string[];
}

interface SubtaskRow {
  id: string;
  key: string;
  points: number;
}

interface SubmissionRow {
  id: string;
  language: string;
  status: string;
  verdict: string | null;
  score: number;
  max_score: number;
  time_ms: number;
  memory_kb: number;
  created_at: Date;
}

export default async function ProblemSubmissionsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { slug } = await params;
  const pool = getPool();
  const problemRes = await pool.query<ProblemRow>(
    `SELECT id, slug, title, time_limit_ms, memory_limit_mb, languages
     FROM problems WHERE slug = $1`,
    [slug],
  );
  const problem = problemRes.rows[0];
  if (!problem) notFound();

  const active = await findActiveContestForProblem(pool, Number(problem.id));

  const subtasksRes = await pool.query<SubtaskRow>(
    `SELECT id, key, points FROM subtasks
     WHERE problem_id = $1 ORDER BY position, id`,
    [problem.id],
  );

  if (!active && user.role !== "admin") notFound();

  // Contestants see only submissions belonging to the active contest so the
  // "best score" here matches /problems and /scoreboard. Admins practicing
  // outside a contest see all of their submissions for the problem.
  const submissionsRes = await pool.query<SubmissionRow>(
    `SELECT id, language, status, verdict, score, max_score, time_ms, memory_kb, created_at
     FROM submissions
     WHERE user_id = $1 AND problem_id = $2
       AND ($3::bigint IS NULL OR contest_id = $3)
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
    [user.id, problem.id, active?.id ?? null],
  );
  const subtasks = subtasksRes.rows;
  const maxScore = subtasks.reduce((sum, st) => sum + st.points, 0);
  const submissions = submissionsRes.rows;
  const bestScore = submissions.reduce((best, s) => (s.status === "done" ? Math.max(best, s.score) : best), 0);
  const solved = submissions.some((s) => s.status === "done" && s.verdict === "AC");
  const acCount = submissions.filter((s) => s.verdict === "AC").length;
  const latest = submissions[0];
  const pct = maxScore > 0 ? Math.max(0, Math.min(100, Math.round((bestScore / maxScore) * 100))) : 0;

  return (
    <>
      <nav className="crumbs" aria-label="เส้นทาง">
        <Link href="/problems">← โจทย์ทั้งหมด</Link>
        <span className="crumb-sep">/</span>
        <Link href={`/problems/${problem.slug}`} className="mono">
          {problem.slug}
        </Link>
        <span className="crumb-sep">/</span>
        <span>การส่งของฉัน</span>
      </nav>

      <div className="submissions-layout">
        <ProblemSidebar
          slug={problem.slug}
          title={problem.title}
          label={active?.label ?? null}
          timeLimitMs={problem.time_limit_ms}
          memoryLimitMb={problem.memory_limit_mb}
          languages={problem.languages ?? []}
          maxScore={maxScore}
          subtasks={subtasks}
          active="submissions"
        />

        <main className="code-main">
          <div className="page-head submissions-head">
            <div>
              <h1 className="page-title">การส่งของฉัน</h1>
              <p className="page-sub">
                <span className="contest-name">{problem.title}</span> · สรุปประวัติการส่งและคะแนนของคุณในข้อนี้
              </p>
            </div>
            <Link href={`/problems/${problem.slug}`} className="btn">
              เขียนโค้ดต่อ →
            </Link>
          </div>

          <div className="submission-summary">
            <section className="score-hero" aria-label="คะแนนปัจจุบัน">
              <span className="score-hero-label">คะแนนปัจจุบัน · คะแนนที่ดีที่สุด</span>
              <div className="score-hero-value">
                {bestScore}
                <span>/ {maxScore}</span>
              </div>
              <div className="score-bar score-bar-lg" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </div>
              <p className="score-hero-note">
                {solved
                  ? "ผ่านโจทย์ข้อนี้แล้ว (Accepted)"
                  : bestScore > 0
                    ? "ได้คะแนนบางส่วน — ลองทดสอบและส่งใหม่ให้ผ่านทุก subtask"
                    : submissions.length > 0
                      ? "ยังไม่ผ่านเทสต์ใด — ทดสอบโค้ดในหน้าโจทย์ก่อนส่งอีกครั้ง"
                      : "ยังไม่มีการส่ง — เริ่มเขียนโค้ดและทดสอบได้ที่หน้าโจทย์"}
              </p>
            </section>

            <div className="summary-stats">
              <div className="summary-stat">
                <span>จำนวนการส่ง</span>
                <strong>{submissions.length}</strong>
              </div>
              <div className="summary-stat">
                <span>ส่งผ่าน (AC)</span>
                <strong>{acCount}</strong>
              </div>
              <div className="summary-stat">
                <span>คะแนนเต็ม</span>
                <strong>{maxScore}</strong>
              </div>
              <div className="summary-stat">
                <span>ส่งล่าสุด</span>
                <strong className="summary-stat-time">
                  {latest ? formatDateTime(latest.created_at) : "—"}
                </strong>
              </div>
            </div>
          </div>

          <section className="panel submissions-history">
            <div className="panel-head">
              <h2>ประวัติการส่ง</h2>
              <span className="panel-meta">ทั้งหมด {submissions.length} รายการ (ล่าสุด 100)</span>
            </div>

            {submissions.length === 0 ? (
              <div className="empty-state submissions-empty">
                <strong>ยังไม่มีการส่งสำหรับข้อนี้</strong>
                <p style={{ margin: "0 0 14px" }}>
                  เข้าไปเขียนโค้ดและทดสอบกับอินพุตก่อน แล้วค่อยส่งคำตอบเมื่อพร้อม
                </p>
                <Link href={`/problems/${problem.slug}`} className="btn">
                  เขียนโค้ด &amp; ทดสอบ →
                </Link>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="submissions-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>สถานะ / ผล</th>
                      <th className="num">คะแนน</th>
                      <th className="num">เวลา / หน่วยความจำ</th>
                      <th>ภาษา</th>
                      <th>ส่งเมื่อ</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {submissions.map((s) => (
                      <tr key={s.id}>
                        <td className="mono">#{s.id}</td>
                        <td>
                          {s.verdict ? (
                            <span className={`badge badge-${s.verdict}`}>{s.verdict}</span>
                          ) : (
                            <span className={`badge badge-${s.status}`}>{s.status}</span>
                          )}
                        </td>
                        <td className="num mono">
                          {s.score} / {s.max_score}
                        </td>
                        <td className="num mono">
                          {formatMs(s.time_ms)} · {formatMemory(s.memory_kb)}
                        </td>
                        <td className="mono">
                          {s.language === "python3" ? "Python 3" : s.language}
                        </td>
                        <td className="small muted">{formatDateTime(s.created_at)}</td>
                        <td className="num">
                          <Link href={`/submissions/${s.id}`}>ดูผล →</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </main>
      </div>
    </>
  );
}
