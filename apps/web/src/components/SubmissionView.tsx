"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { STATUS_LABELS, VERDICT_LABELS, type SubmissionStatus, type Verdict } from "@npc/shared";

interface SubmissionData {
  submission: {
    id: number;
    language: string;
    status: string;
    verdict: string | null;
    score: number;
    maxScore: number;
    timeMs: number;
    memoryKb: number;
    compileOutput: string | null;
    problemSlug: string;
    problemTitle: string;
    createdAt: string;
    finishedAt: string | null;
  };
  subtasks: Array<{
    subtaskId: number;
    key: string;
    passed: boolean;
    points: number;
    maxPoints: number;
  }>;
  tests: Array<{
    key: string;
    subtaskKey: string;
    verdict: string;
    timeMs: number;
    memoryKb: number;
    message: string | null;
  }>;
}

function fmtMs(ms: number): string {
  if (!ms) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function fmtMem(kb: number): string {
  if (!kb) return "—";
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Bangkok",
  }).format(new Date(iso));
}

function verdictLabel(v: string | null): string {
  if (!v) return "";
  return VERDICT_LABELS[v as Verdict] ?? v;
}

export function SubmissionView({ id }: { id: number }) {
  const [data, setData] = useState<SubmissionData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load() {
      if (stopped) return;
      try {
        const res = await fetch(`/api/submissions/${id}`, { cache: "no-store" });
        if (res.status === 401) {
          window.location.href = "/login";
          return;
        }
        const body = (await res.json().catch(() => ({}))) as SubmissionData & { error?: string };
        if (stopped) return;
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setData(body);
        setError(null);
        const status = body.submission.status;
        if (status === "queued" || status === "judging") {
          timer = setTimeout(load, 1500);
        }
      } catch (e) {
        if (stopped) return;
        setError((e as Error).message);
        timer = setTimeout(load, 3000);
      }
    }

    void load();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  if (!data) {
    return (
      <div className="panel">
        {error ? (
          <div className="alert alert-error">{error}</div>
        ) : (
          <span className="muted">กำลังโหลดผลการตรวจ #{id}...</span>
        )}
      </div>
    );
  }

  const s = data.submission;
  const pending = s.status === "queued" || s.status === "judging";
  const tone = s.verdict ?? s.status;
  const statusLabel = STATUS_LABELS[s.status as SubmissionStatus] ?? s.status;
  const ratio = s.maxScore > 0 ? Math.max(0, Math.min(100, (s.score / s.maxScore) * 100)) : 0;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <nav className="crumbs" aria-label="เส้นทาง">
        <Link href="/problems">← โจทย์ทั้งหมด</Link>
        <span className="crumb-sep">/</span>
        <Link href={`/problems/${s.problemSlug}`}>{s.problemTitle}</Link>
        <span className="crumb-sep">/</span>
        <span className="mono">#{s.id}</span>
      </nav>

      <div className="result-head">
        <div>
          <h1 className="page-title">ผลการตรวจ #{s.id}</h1>
          <p className="page-sub">
            ข้อ {s.problemTitle} · ภาษา {s.language} · ส่งเมื่อ {fmtTime(s.createdAt)}
          </p>
        </div>
        <Link className="btn btn-secondary" href={`/problems/${s.problemSlug}`}>
          กลับไปที่โจทย์
        </Link>
      </div>

      {error ? <div className="alert alert-error">{error}</div> : null}

      <section className={`result-hero tone-${tone}`} aria-label="สรุปผลการตรวจ">
        <div>
          <div className={`verdict-code${s.verdict ? "" : " is-status"}`}>
            {s.verdict ?? statusLabel}
          </div>
          {s.verdict ? <div className="verdict-label">{verdictLabel(s.verdict)}</div> : null}
        </div>
        <div className="result-score">
          <div className="result-score-label">คะแนน</div>
          <div className="result-score-value">
            {s.score}
            <span>/{s.maxScore}</span>
          </div>
        </div>
        <div className="result-bar" aria-hidden="true">
          <span style={{ width: `${ratio}%` }} />
        </div>
      </section>

      <div className="stat-grid">
        <div className="stat">
          <div className="k">สถานะ</div>
          <div className="v">
            <span className={`badge badge-${s.status}`}>{statusLabel}</span>
          </div>
        </div>
        <div className="stat">
          <div className="k">เวลาสูงสุด</div>
          <div className="v mono">{fmtMs(s.timeMs)}</div>
        </div>
        <div className="stat">
          <div className="k">หน่วยความจำสูงสุด</div>
          <div className="v mono">{fmtMem(s.memoryKb)}</div>
        </div>
        <div className="stat">
          <div className="k">ตรวจเสร็จเมื่อ</div>
          <div className="v v-small">{fmtTime(s.finishedAt)}</div>
        </div>
      </div>

      {pending ? (
        <div className="alert alert-info">
          {s.status === "queued"
            ? "คำตอบอยู่ในคิว หน้านี้จะอัปเดตผลอัตโนมัติเมื่อเริ่มตรวจ"
            : "กำลังตรวจคำตอบ หน้านี้จะอัปเดตผลอัตโนมัติ"}
        </div>
      ) : null}

      {s.compileOutput ? (
        <section className="panel">
          <h3>ข้อความจากขั้นตอนตรวจ syntax / ระบบ</h3>
          <pre className="output">{s.compileOutput}</pre>
        </section>
      ) : null}

      {data.subtasks.length > 0 ? (
        <section className="panel">
          <h2>คะแนนราย subtask</h2>
          <div className="subtask-grid">
            {data.subtasks.map((st) => {
              const pct = st.maxPoints > 0 ? Math.round((st.points / st.maxPoints) * 100) : 0;
              return (
                <div
                  key={st.subtaskId}
                  className={`subtask-card ${st.passed ? "is-passed" : "is-failed"}`}
                >
                  <div className="subtask-top">
                    <span className="subtask-key">{st.key}</span>
                    <span className={`badge badge-${st.passed ? "AC" : "WA"}`}>
                      {st.passed ? "ผ่าน" : "ไม่ผ่าน"}
                    </span>
                  </div>
                  <div className="subtask-points">
                    <strong>{st.points}</strong>
                    <span>/ {st.maxPoints} คะแนน</span>
                  </div>
                  <div className="subtask-bar" aria-hidden="true">
                    <span style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {data.tests.length > 0 ? (
        <section className="panel">
          <h2>ผลรายเทสต์</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>เทสต์</th>
                  <th>Subtask</th>
                  <th>ผล</th>
                  <th className="num">เวลา</th>
                  <th className="num">หน่วยความจำ</th>
                  <th>ข้อความ</th>
                </tr>
              </thead>
              <tbody>
                {data.tests.map((t) => (
                  <tr key={`${t.subtaskKey}-${t.key}`}>
                    <td className="mono">{t.key}</td>
                    <td>{t.subtaskKey}</td>
                    <td>
                      <span className={`badge badge-${t.verdict}`} title={verdictLabel(t.verdict)}>
                        {t.verdict}
                      </span>
                    </td>
                    <td className="num mono">{fmtMs(t.timeMs)}</td>
                    <td className="num mono">{fmtMem(t.memoryKb)}</td>
                    <td className="small muted">{t.message ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
