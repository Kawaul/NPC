import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminPanel } from "@/components/AdminPanel";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

interface ContestRow {
  id: string;
  slug: string;
  title: string;
  start_at: Date;
  end_at: Date;
  problems: Array<{ id: string; title: string; label: string }>;
}

interface AuditRow {
  id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown>;
  created_at: Date;
  actor_username: string | null;
}

const ACTION_LABELS: Record<string, string> = {
  "user.create": "สร้างผู้ใช้",
  "user.disable": "ระงับผู้ใช้",
  "user.enable": "เปิดใช้งานผู้ใช้",
  "user.reset_password": "รีเซ็ตรหัสผ่าน",
  "contest.create": "สร้างรอบแข่งขัน",
  "contest_problem.attach": "ผูกโจทย์เข้ากับรอบ",
};

export default async function AdminPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  if (user.role !== "admin") {
    return (
      <>
        <h1 className="page-title">จัดการระบบ</h1>
        <div className="alert alert-error">หน้านี้สำหรับแอดมินเท่านั้น</div>
      </>
    );
  }

  const pool = getPool();
  const [usersRes, problemsRes, contestsRes, linksRes, auditRes] = await Promise.all([
    pool.query<{
      id: string;
      username: string;
      display_name: string;
      role: string;
      disabled_at: Date | null;
      created_at: Date;
    }>("SELECT id, username, display_name, role, disabled_at, created_at FROM users ORDER BY id"),
    pool.query<{ id: string; slug: string; title: string }>(
      "SELECT id, slug, title FROM problems ORDER BY slug",
    ),
    pool.query<{ id: string; slug: string; title: string; start_at: Date; end_at: Date }>(
      "SELECT id, slug, title, start_at, end_at FROM contests ORDER BY start_at DESC, id DESC",
    ),
    pool.query<{ contest_id: string; problem_id: string; label: string; title: string }>(
      `SELECT cp.contest_id, cp.problem_id, cp.label, p.title
       FROM contest_problems cp JOIN problems p ON p.id = cp.problem_id
       ORDER BY cp.label, p.id`,
    ),
    pool.query<AuditRow>(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.details, a.created_at,
              u.username AS actor_username
       FROM admin_audit_log a
       LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 50`,
    ),
  ]);

  const contests: ContestRow[] = contestsRes.rows.map((c) => ({
    ...c,
    problems: linksRes.rows
      .filter((l) => String(l.contest_id) === String(c.id))
      .map((l) => ({ id: String(l.problem_id), title: l.title, label: l.label })),
  }));

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">จัดการระบบ</h1>
          <p className="page-sub">
            สร้างบัญชีผู้เข้าแข่งขัน สร้างรอบแข่งขัน และผูกโจทย์เข้ากับรอบ — การนำเข้าโจทย์ใช้สคริปต์{" "}
            <code>npm run import-problem</code>
          </p>
        </div>
      </div>

      <AdminPanel
        currentUserId={user.id}
        users={usersRes.rows.map((u) => ({
          id: Number(u.id),
          username: u.username,
          displayName: u.display_name,
          role: u.role,
          disabled: u.disabled_at !== null,
        }))}
        problems={problemsRes.rows.map((p) => ({
          id: Number(p.id),
          slug: p.slug,
          title: p.title,
        }))}
        contests={contests.map((c) => ({
          id: Number(c.id),
          title: c.title,
          slug: c.slug,
          problems: c.problems.map((p) => ({
            id: Number(p.id),
            title: p.title,
            label: p.label,
          })),
        }))}
      />

      <div className="card" style={{ marginTop: 20 }}>
        <h2>บันทึกการจัดการล่าสุด ({auditRes.rows.length})</h2>
        {auditRes.rows.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            ยังไม่มีบันทึกการจัดการ
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>เวลา</th>
                  <th>ผู้จัดการ</th>
                  <th>การกระทำ</th>
                  <th>เป้าหมาย</th>
                  <th>รายละเอียด</th>
                </tr>
              </thead>
              <tbody>
                {auditRes.rows.map((a) => (
                  <tr key={a.id}>
                    <td className="small">{formatDateTime(a.created_at)}</td>
                    <td className="mono">{a.actor_username ?? "—"}</td>
                    <td>{ACTION_LABELS[a.action] ?? a.action}</td>
                    <td className="mono">
                      {a.target_type}
                      {a.target_id ? ` #${a.target_id}` : ""}
                    </td>
                    <td className="small muted mono">
                      {Object.keys(a.details ?? {}).length > 0 ? JSON.stringify(a.details) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h2>ลิงก์ที่เกี่ยวข้อง</h2>
        <p className="muted small" style={{ margin: 0 }}>
          ดูโจทย์ทั้งหมดได้ผ่าน <Link href="/problems">หน้าโจทย์</Link> (แสดงเฉพาะข้อในรอบที่เปิดอยู่) — โค้ดและเอกสารอยู่ใน repository
        </p>
      </div>
    </>
  );
}
