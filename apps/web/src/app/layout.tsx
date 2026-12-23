import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { LogoutButton } from "@/components/LogoutButton";
import { getSessionUser } from "@/lib/auth";
import "./globals.css";

export const metadata: Metadata = {
  title: "NPC — Online Judge",
  description: "ระบบตรวจโค้ดสำหรับการแข่งขันเขียนโปรแกรม (IOI-style scoring)",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  let user = null;
  try {
    user = await getSessionUser();
  } catch {
    user = null; // database not reachable yet; pages will surface their own errors
  }

  return (
    <html lang="th">
      <body>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand">
              NPC<span>judge</span>
            </Link>
            <nav className="nav">
              <Link href="/problems">โจทย์</Link>
              <Link href="/scoreboard">สกอร์บอร์ด</Link>
              {user?.role === "admin" ? <Link href="/admin">จัดการ</Link> : null}
            </nav>
            <div className="nav-user">
              {user ? (
                <>
                  <span className="muted">{user.displayName}</span>
                  <LogoutButton />
                </>
              ) : (
                <Link href="/login">เข้าสู่ระบบ</Link>
              )}
            </div>
          </div>
        </header>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
