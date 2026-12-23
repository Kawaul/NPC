import { redirect } from "next/navigation";
import { LoginForm } from "@/components/LoginForm";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getSessionUser().catch(() => null);
  if (user) redirect("/problems");

  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

  return (
    <div className="login-wrap">
      <h1>เข้าสู่ระบบ</h1>
      <p className="page-sub">NPC — ระบบตรวจโค้ดสำหรับการแข่งขัน</p>
      <LoginForm siteKey={siteKey} />
    </div>
  );
}
