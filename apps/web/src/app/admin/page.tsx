import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminPanel } from "@/components/AdminPanel";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

interface ContestRow {
  id: string;
  slug: string;
  title: string;
  start_at: Date;
  end_at: Date;
  problems: Array<{ id: string; title: string; label: string }>;
}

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
  const [usersRes, problemsRes, contestsRes, linksRes] = await Promise.all([
    pool.query<{ id: string; username: string; display_name: string; role: string; created_at: Date }>(
      "SELECT id, username, display_name, role, created_at FROM users ORDER BY id",
    ),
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
        users={usersRes.rows.map((u) => ({
          id: Number(u.id),
          username: u.username,
          displayName: u.display_name,
          role: u.role,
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
        <h2>ลิงก์ที่เกี่ยวข้อง</h2>
        <p className="muted small" style={{ margin: 0 }}>
          ดูโจทย์ทั้งหมดได้ผ่าน <Link href="/problems">หน้าโจทย์</Link> (แสดงเฉพาะข้อในรอบที่เปิดอยู่) — โค้ดและเอกสารอยู่ใน repository
        </p>
      </div>
    </>
  );
}
