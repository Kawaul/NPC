import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Anuphan, JetBrains_Mono } from "next/font/google";
import { LogoutButton } from "@/components/LogoutButton";
import { NavLinks } from "@/components/NavLinks";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getSessionUser } from "@/lib/auth";
import "./globals.css";

const anuphan = Anuphan({
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-anuphan",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "NPC — Online Judge",
  description: "ระบบตรวจโค้ดสำหรับการแข่งขันเขียนโปรแกรม (IOI-style scoring)",
  authors: [{ name: "นายกวินภพ ทองรักษ์" }],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  let user = null;
  try {
    user = await getSessionUser();
  } catch {
    user = null; // database not reachable yet; pages will surface their own errors
  }

  const cookieStore = await cookies();
  const theme = cookieStore.get("npc-theme")?.value === "dark" ? "dark" : "light";

  return (
    <html
      lang="th"
      data-theme={theme === "dark" ? "dark" : undefined}
      className={`${anuphan.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand" aria-label="NPC Online Judge">
              <span className="brand-mark" aria-hidden="true">
                N
              </span>
              <span className="brand-name">NPC</span>
              <span className="brand-sub">ONLINE JUDGE</span>
            </Link>
            {user ? (
              <nav className="nav" aria-label="เมนูหลัก">
                <NavLinks isAdmin={user.role === "admin"} />
              </nav>
            ) : null}
            <div className="nav-user">
              {user ? (
                <span className="user-chip">
                  <span className="user-name">{user.displayName}</span>
                  <span className="user-handle">@{user.username}</span>
                </span>
              ) : null}
              <ThemeToggle initialTheme={theme} />
              {user ? <LogoutButton /> : null}
            </div>
          </div>
        </header>
        <main className="container">{children}</main>
        <footer className="site-footer">
          <div className="site-footer-inner">
            <span>NPC — Online Judge</span>
            <span className="site-credit">พัฒนาโดย นายกวินภพ ทองรักษ์</span>
            <span>IOI-style scoring · Python 3</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
