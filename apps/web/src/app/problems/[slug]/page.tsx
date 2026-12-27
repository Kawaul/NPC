import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import "katex/dist/katex.min.css";
import { LANGUAGES } from "@npc/shared";
import { ProblemSidebar } from "@/components/ProblemSidebar";
import { ProtectedStatement } from "@/components/ProtectedStatement";
import { SubmitForm } from "@/components/SubmitForm";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { formatMemory, formatMs } from "@/lib/format";
import { findActiveContestForProblem } from "@/lib/problem-access";

export const dynamic = "force-dynamic";

interface ProblemRow {
  id: string;
  slug: string;
  title: string;
  statement_md: string;
  time_limit_ms: number;
  memory_limit_mb: number;
  checker: string;
  languages: string[];
}

interface SubtaskRow {
  id: string;
  key: string;
  points: number;
  test_count: number;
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
    `SELECT id, slug, title, statement_md, time_limit_ms, memory_limit_mb, checker, languages
     FROM problems WHERE slug = $1`,
    [slug],
  );
  const problem = problemRes.rows[0];
  if (!problem) notFound();

  const [active, subtasksRes] = await Promise.all([
    findActiveContestForProblem(pool, Number(problem.id)),
    pool.query<SubtaskRow>(
      `SELECT st.id, st.key, st.points,
              (SELECT count(*)::int FROM tests t WHERE t.subtask_id = st.id) AS test_count
       FROM subtasks st WHERE st.problem_id = $1 ORDER BY st.position, st.id`,
      [problem.id],
    ),
  ]);

  // Outside an open contest, problems are visible only to admins (practice).
  if (!active && user.role !== "admin") notFound();

  const supportedLanguages = (Array.isArray(problem.languages) ? problem.languages : []).filter(
    (language) => (LANGUAGES as readonly string[]).includes(language),
  );
  const canSubmit = Boolean(active) || user.role === "admin";
  const maxScore = subtasksRes.rows.reduce((sum, st) => sum + st.points, 0);

  return (
    <>
      <nav className="crumbs" aria-label="เส้นทาง">
        <Link href="/problems">← โจทย์ทั้งหมด</Link>
        <span className="crumb-sep">/</span>
        <span className="mono">{problem.slug}</span>
      </nav>

      <div className="workspace-layout">
        <ProblemSidebar
          slug={problem.slug}
          title={problem.title}
          label={active?.label ?? null}
          timeLimitMs={problem.time_limit_ms}
          memoryLimitMb={problem.memory_limit_mb}
          languages={problem.languages ?? []}
          maxScore={maxScore}
          subtasks={subtasksRes.rows}
          active="workspace"
        />

        <section className="workspace-pane statement-pane" aria-label="โจทย์">
          <div className="pane-head">
            <span className="pane-head-title">STATEMENT</span>
            <span className="pane-head-meta">
              {formatMs(problem.time_limit_ms)} · {formatMemory(problem.memory_limit_mb * 1024)} ·{" "}
              {maxScore} คะแนน
            </span>
          </div>
          <div className="statement-pane-scroll">
            <div className="workspace-problem-head">
              {active ? (
                <span className="label-badge" aria-label={`ข้อ ${active.label}`}>
                  {active.label}
                </span>
              ) : null}
              <h1 className="workspace-title">{problem.title}</h1>
            </div>
            <ProtectedStatement markdown={problem.statement_md} />
          </div>
        </section>

        <section className="workspace-pane code-pane" aria-label="เขียนโค้ดและทดสอบ">
          {canSubmit && supportedLanguages.length > 0 ? (
            <SubmitForm
              problemId={Number(problem.id)}
              userId={user.id}
              languages={supportedLanguages}
            />
          ) : canSubmit ? (
            <div className="code-pane-empty">
              <div className="alert alert-error">ข้อนี้ยังไม่มีภาษาที่ระบบรองรับ</div>
            </div>
          ) : (
            <div className="code-pane-empty">
              <div className="alert alert-info">
                ขณะนี้ไม่มีรอบแข่งขันที่เปิดให้ส่งข้อนี้
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
