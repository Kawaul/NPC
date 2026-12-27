import { redirect } from "next/navigation";
import { LoginForm } from "@/components/LoginForm";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getSessionUser().catch(() => null);
  if (user) redirect("/problems");

  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

  return (
    <div className="login-shell">
      <section className="login-poster" aria-hidden="true">
        <span className="poster-ghost">NPC</span>
        <div className="poster-top">
          <span className="poster-tag">NPC / ONLINE JUDGE</span>
          <span className="poster-lang">PYTHON 3</span>
        </div>
        <div className="poster-main">
          <p className="poster-title">
            เขียนโค้ด
            <br />
            <em>ส่ง</em>
            <br />
            <span className="poster-invert">ตัดสิน</span>
          </p>
          <p className="poster-desc">
            ระบบตรวจคำตอบออนไลน์แบบ IOI-style scoring สำหรับการแข่งขันเขียนโปรแกรม
          </p>
        </div>
        <div className="poster-foot">
          <span>SUBTASK SCORING</span>
          <span>SANDBOXED JUDGE</span>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-panel-inner">
          <h1 className="login-title">เข้าสู่ระบบ</h1>
          <p className="login-sub">ใช้บัญชีที่ผู้จัดงานสร้างให้เพื่อเข้าสู่การแข่งขัน</p>
          <LoginForm siteKey={siteKey} />
        </div>
      </section>
    </div>
  );
}
