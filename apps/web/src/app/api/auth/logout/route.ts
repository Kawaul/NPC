import { NextResponse, type NextRequest } from "next/server";
import { hashToken } from "@npc/shared/crypto";
import { getPool } from "@/lib/db";
import { clearSessionCookie, SESSION_COOKIE } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    await getPool()
      .query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)])
      .catch(() => undefined);
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
