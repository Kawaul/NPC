"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();

  const items = [
    {
      href: "/problems",
      label: "โจทย์",
      active: pathname === "/problems" || pathname.startsWith("/problems/"),
    },
    {
      href: "/scoreboard",
      label: "สกอร์บอร์ด",
      active: pathname.startsWith("/scoreboard"),
    },
    ...(isAdmin
      ? [{ href: "/admin", label: "จัดการ", active: pathname.startsWith("/admin") }]
      : []),
  ];

  return (
    <>
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`nav-link${item.active ? " is-active" : ""}`}
          aria-current={item.active ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </>
  );
}
