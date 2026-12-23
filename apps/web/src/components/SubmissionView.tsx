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
      <div className="card">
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

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="between">
        <div>
          <h1 className="page-title">
            ผลการตรวจ #{s.id}{" "}
            {s.verdict ? (
              <span className={`badge badge-${s.verdict}`} title={verdictLabel(s.verdict)}>
                {s.verdict}
              </span>
            ) : null}
          </h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            ข้อ <Link href={`/problems/${s.problemSlug}`}>{s.problemTitle}</Link> · ภาษา {s.language} ·
            ส่งเมื่อ {fmtTime(s.createdAt)}
          </p>
        </div>
        <Link className="btn btn-ghost" href={`/problems/${s.problemSlug}`}>
          กลับไปที่โจทย์
        </Link>
      </div>

      {error ? <div className="alert alert-error">{error}</div> : null}

      <div className="card stack">
        <div className="summary-grid">
          <div className="stat">
            <div className="k">สถานะ</div>
            <div className="v">
              <span className={`badge badge-${s.status}`}>
                {STATUS_LABELS[s.status as SubmissionStatus] ?? s.status}
              </span>
            </div>
          </div>
          <div className="stat">
            <div className="k">คะแนน</div>
            <div className="v">
              {s.score} / {s.maxScore}
            </div>
          </div>
          <div className="stat">
            <div className="k">เวลาสูงสุด</div>
            <div className="v">{fmtMs(s.timeMs)}</div>
          </div>
          <div className="stat">
            <div className="k">หน่วยความจำสูงสุด</div>
            <div className="v">{fmtMem(s.memoryKb)}</div>
          </div>
          <div className="stat">
            <div className="k">ตรวจเสร็จเมื่อ</div>
            <div className="v" style={{ fontSize: 14 }}>
              {fmtTime(s.finishedAt)}
            </div>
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
          <div>
            <h3>ข้อความจากขั้นตอนตรวจ syntax / ระบบ</h3>
            <pre className="output">{s.compileOutput}</pre>
          </div>
        ) : null}
      </div>

      {data.subtasks.length > 0 ? (
        <div className="card">
          <h2>คะแนนราย subtask</h2>
          <div className="subtask-list">
            {data.subtasks.map((st) => (
              <div key={st.subtaskId} className={`subtask-chip ${st.passed ? "passed" : "failed"}`}>
                <div className="between">
                  <strong>{st.key}</strong>
                  <span className={`badge ${st.passed ? "badge-AC" : "badge-WA"}`}>
                    {st.passed ? "ผ่าน" : "ไม่ผ่าน"}
                  </span>
                </div>
                <div className="muted small">
                  {st.points} / {st.maxPoints} คะแนน
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {data.tests.length > 0 ? (
        <div className="card">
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
                    <td className="num">{fmtMs(t.timeMs)}</td>
                    <td className="num">{fmtMem(t.memoryKb)}</td>
                    <td className="small muted">{t.message ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
