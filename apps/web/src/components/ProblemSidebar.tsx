import Link from "next/link";
import { formatMemory, formatMs } from "@/lib/format";

interface SubtaskLite {
  id: string;
  key: string;
  points: number;
}

const LANGUAGE_LABELS: Record<string, string> = { python3: "Python 3" };

export function ProblemSidebar({
  slug,
  title,
  label,
  timeLimitMs,
  memoryLimitMb,
  languages,
  maxScore,
  subtasks,
  active,
}: {
  slug: string;
  title: string;
  label: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  languages: readonly string[];
  maxScore: number;
  subtasks: readonly SubtaskLite[];
  active: "workspace" | "submissions";
}) {
  const languageText =
    languages.map((l) => LANGUAGE_LABELS[l] ?? l).join(", ") || "—";
  return (
    <aside className="code-sidebar workspace-sidebar" aria-label="เมนูข้อนี้">
      <div className="code-side-head">
        {label ? (
          <span className="label-badge" aria-label={`ข้อ ${label}`}>
            {label}
          </span>
        ) : null}
        <div style={{ minWidth: 0 }}>
          <span className="code-side-kicker">WORKSPACE</span>
          <h1 className="code-side-title">{title}</h1>
        </div>
      </div>

      <nav className="side-nav" aria-label="ส่วนของข้อนี้">
        <Link
          href={`/problems/${slug}`}
          className={`side-link${active === "workspace" ? " is-active" : ""}`}
          aria-current={active === "workspace" ? "page" : undefined}
        >
          โจทย์ &amp; เขียนโค้ด
        </Link>
        <Link
          href={`/problems/${slug}/submissions`}
          className={`side-link${active === "submissions" ? " is-active" : ""}`}
          aria-current={active === "submissions" ? "page" : undefined}
        >
          การส่งของฉัน
        </Link>
      </nav>

      <div className="side-meta">
        <div className="side-meta-row">
          <span>เวลาจำกัด</span>
          <strong>{formatMs(timeLimitMs)}</strong>
        </div>
        <div className="side-meta-row">
          <span>หน่วยความจำ</span>
          <strong>{formatMemory(memoryLimitMb * 1024)}</strong>
        </div>
        <div className="side-meta-row">
          <span>คะแนนเต็ม</span>
          <strong>{maxScore}</strong>
        </div>
        <div className="side-meta-row">
          <span>ภาษา</span>
          <strong>{languageText}</strong>
        </div>
      </div>

      {subtasks.length > 0 ? (
        <div className="side-subtasks-wrap">
          <p className="side-section-title">SUBTASKS</p>
          <div className="side-subtasks">
            {subtasks.map((st) => (
              <span key={st.id} className="side-subtask">
                <span>{st.key}</span>
                <strong>{st.points} คะแนน</strong>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
