"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ROLES } from "@npc/shared";

interface UserItem {
  id: number;
  username: string;
  displayName: string;
  role: string;
}
interface ProblemItem {
  id: number;
  slug: string;
  title: string;
}
interface ContestItem {
  id: number;
  title: string;
  slug: string;
  problems: Array<{ id: number; title: string; label: string }>;
}

async function postJson(
  url: string,
  body: unknown,
): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: (data.error as string | undefined) ?? `HTTP ${res.status}` };
    return { ok: true, data };
  } catch {
    return { ok: false, error: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" };
  }
}

function Notice({ value }: { value: { kind: "ok" | "error"; text: string } | null }) {
  if (!value) return null;
  return (
    <div className={`alert ${value.kind === "ok" ? "alert-success" : "alert-error"}`}>{value.text}</div>
  );
}

export function AdminPanel({
  users,
  problems,
  contests,
}: {
  users: UserItem[];
  problems: ProblemItem[];
  contests: ContestItem[];
}) {
  const router = useRouter();

  // ---- create user ----
  const [uUsername, setUUsername] = useState("");
  const [uName, setUName] = useState("");
  const [uPassword, setUPassword] = useState("");
  const [uRole, setURole] = useState<string>("contestant");
  const [uBusy, setUBusy] = useState(false);
  const [uNotice, setUNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function onCreateUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setUBusy(true);
    setUNotice(null);
    const r = await postJson("/api/admin/users", {
      username: uUsername.trim(),
      displayName: uName.trim() || uUsername.trim(),
      password: uPassword,
      role: uRole,
    });
    setUBusy(false);
    if (!r.ok) {
      setUNotice({ kind: "error", text: r.error ?? "สร้างผู้ใช้ไม่สำเร็จ" });
      return;
    }
    setUNotice({ kind: "ok", text: `สร้างผู้ใช้ "${uUsername.trim()}" แล้ว` });
    setUUsername("");
    setUName("");
    setUPassword("");
    router.refresh();
  }

  // ---- create contest ----
  const now = new Date();
  const fmtLocal = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const [cSlug, setCSlug] = useState("");
  const [cTitle, setCTitle] = useState("");
  const [cStart, setCStart] = useState(fmtLocal(now));
  const [cEnd, setCEnd] = useState(fmtLocal(new Date(now.getTime() + 3 * 60 * 60 * 1000)));
  const [cBusy, setCBusy] = useState(false);
  const [cNotice, setCNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function onCreateContest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const start = new Date(cStart);
    const end = new Date(cEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setCNotice({ kind: "error", text: "วันเวลาไม่ถูกต้อง" });
      return;
    }
    setCBusy(true);
    setCNotice(null);
    const r = await postJson("/api/admin/contests", {
      slug: cSlug.trim(),
      title: cTitle.trim(),
      startAt: start.toISOString(),
      endAt: end.toISOString(),
    });
    setCBusy(false);
    if (!r.ok) {
      setCNotice({ kind: "error", text: r.error ?? "สร้างรอบแข่งขันไม่สำเร็จ" });
      return;
    }
    setCNotice({ kind: "ok", text: `สร้างรอบแข่งขัน "${cTitle.trim()}" แล้ว (id ${String(r.data?.id ?? "")})` });
    setCSlug("");
    setCTitle("");
    router.refresh();
  }

  // ---- attach problem to contest ----
  const [aContestId, setAContestId] = useState(contests[0] ? String(contests[0].id) : "");
  const [aProblemId, setAProblemId] = useState(problems[0] ? String(problems[0].id) : "");
  const [aLabel, setALabel] = useState("A");
  const [aBusy, setABusy] = useState(false);
  const [aNotice, setANotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function onAttach(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!aContestId || !aProblemId) {
      setANotice({ kind: "error", text: "กรุณาเลือกรอบแข่งขันและโจทย์" });
      return;
    }
    setABusy(true);
    setANotice(null);
    const r = await postJson(`/api/admin/contests/${aContestId}/problems`, {
      problemId: Number(aProblemId),
      label: aLabel.trim(),
    });
    setABusy(false);
    if (!r.ok) {
      setANotice({ kind: "error", text: r.error ?? "ผูกโจทย์ไม่สำเร็จ" });
      return;
    }
    setANotice({ kind: "ok", text: `ผูกโจทย์เป็นข้อ ${aLabel.trim().toUpperCase()} แล้ว` });
    router.refresh();
  }

  return (
    <>
      <div className="admin-grid">
        <form className="card stack" onSubmit={onCreateUser}>
          <h2>สร้างบัญชีผู้ใช้</h2>
          <label className="field">
            ชื่อผู้ใช้ (3–32 ตัวอักษร a-z 0-9 _ . -)
            <input type="text" value={uUsername} onChange={(e) => setUUsername(e.target.value)} required />
          </label>
          <label className="field">
            ชื่อที่แสดง
            <input type="text" value={uName} onChange={(e) => setUName(e.target.value)} placeholder="ไม่บังคับ" />
          </label>
          <label className="field">
            รหัสผ่านเริ่มต้น (อย่างน้อย 8 ตัวอักษร)
            <input
              type="password"
              value={uPassword}
              onChange={(e) => setUPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <label className="field">
            บทบาท
            <select value={uRole} onChange={(e) => setURole(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <Notice value={uNotice} />
          <button className="btn" type="submit" disabled={uBusy}>
            {uBusy ? "กำลังสร้าง..." : "สร้างผู้ใช้"}
          </button>
        </form>

        <form className="card stack" onSubmit={onCreateContest}>
          <h2>สร้างรอบแข่งขัน</h2>
          <label className="field">
            Slug (a-z และ -)
            <input type="text" value={cSlug} onChange={(e) => setCSlug(e.target.value)} required placeholder="round-1" />
          </label>
          <label className="field">
            ชื่อรอบแข่งขัน
            <input type="text" value={cTitle} onChange={(e) => setCTitle(e.target.value)} required />
          </label>
          <label className="field">
            เริ่ม (เวลาท้องถิ่นของเครื่องคุณ)
            <input type="datetime-local" value={cStart} onChange={(e) => setCStart(e.target.value)} required />
          </label>
          <label className="field">
            สิ้นสุด
            <input type="datetime-local" value={cEnd} onChange={(e) => setCEnd(e.target.value)} required />
          </label>
          <Notice value={cNotice} />
          <button className="btn" type="submit" disabled={cBusy}>
            {cBusy ? "กำลังสร้าง..." : "สร้างรอบแข่งขัน"}
          </button>
        </form>

        <form className="card stack" onSubmit={onAttach}>
          <h2>ผูกโจทย์เข้ากับรอบ</h2>
          <label className="field">
            รอบแข่งขัน
            <select value={aContestId} onChange={(e) => setAContestId(e.target.value)} required>
              {contests.length === 0 ? <option value="">— ยังไม่มีรอบ —</option> : null}
              {contests.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} (#{c.id})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            โจทย์
            <select value={aProblemId} onChange={(e) => setAProblemId(e.target.value)} required>
              {problems.length === 0 ? <option value="">— ยังไม่มีโจทย์ (ใช้ import-problem) —</option> : null}
              {problems.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.slug})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            ป้ายข้อ (เช่น A, B, C)
            <input type="text" value={aLabel} onChange={(e) => setALabel(e.target.value)} required maxLength={4} />
          </label>
          <Notice value={aNotice} />
          <button className="btn" type="submit" disabled={aBusy || contests.length === 0 || problems.length === 0}>
            {aBusy ? "กำลังผูก..." : "ผูกโจทย์"}
          </button>
        </form>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h2>รอบแข่งขันและโจทย์</h2>
        {contests.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            ยังไม่มีรอบแข่งขัน
          </p>
        ) : (
          contests.map((c) => (
            <div key={c.id} className="contest-item">
              <strong>{c.title}</strong> <span className="muted small">#{c.id} · {c.slug}</span>
              <div style={{ marginTop: 6 }}>
                {c.problems.length === 0 ? (
                  <span className="muted small">ยังไม่มีโจทย์ในรอบนี้</span>
                ) : (
                  <div className="row">
                    {c.problems.map((p) => (
                      <span key={p.id} className="badge badge-neutral">
                        {p.label}: {p.title}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <h2>ผู้ใช้ ({users.length})</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>ชื่อผู้ใช้</th>
                <th>ชื่อที่แสดง</th>
                <th>บทบาท</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>{u.id}</td>
                  <td className="mono">{u.username}</td>
                  <td>{u.displayName}</td>
                  <td>
                    <span className={`badge ${u.role === "admin" ? "badge-AC" : "badge-neutral"}`}>{u.role}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
