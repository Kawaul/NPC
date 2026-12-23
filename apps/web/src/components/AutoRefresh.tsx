"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Periodically re-fetch server components of the current route. */
export function AutoRefresh({ intervalMs = 10000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(timer);
  }, [router, intervalMs]);
  return null;
}
