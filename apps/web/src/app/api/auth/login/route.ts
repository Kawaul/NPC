import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hashPassword, verifyPassword } from "@npc/shared/crypto";
import { getPool } from "@/lib/db";
import { createSession, setSessionCookie } from "@/lib/auth";
import { allow, clientIp } from "@/lib/rate-limit";
import { verifyTurnstile } from "@/lib/turnstile";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
  turnstileToken: z.string().max(4096).optional(),
});

// Used for non-existent users so both failure paths cost one scrypt call.
const DUMMY_HASH = hashPassword("npc-timing-equalizer");

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "คำขอต้องมาจากหน้าเว็บนี้เท่านั้น" }, { status: 403 });
  }
  const ip = clientIp(req);
  // Generous per-IP cap (shared NAT/computer-lab venue) + strict per-username
  // cap so one account cannot be brute-forced while many contestants log in.
  if (!allow(`login:ip:${ip}`, 600, 5 * 60_000)) {
    return NextResponse.json(
      { error: "ลองเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่" },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "กรุณากรอกชื่อผู้ใช้และรหัสผ่าน" }, { status: 400 });
  }
  if (!allow(`login:user:${ip}:${parsed.data.username.toLowerCase()}`, 10, 5 * 60_000)) {
    return NextResponse.json(
      { error: "ลองเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่" },
      { status: 429 },
    );
  }

  if (!(await verifyTurnstile(parsed.data.turnstileToken, ip))) {
    return NextResponse.json(
      { error: "การยืนยันตัวตนกับ Cloudflare ไม่ผ่าน กรุณาลองใหม่" },
      { status: 403 },
    );
  }

  const pool = getPool();
  const { rows } = await pool.query(
    "SELECT id, username, role, password_hash, disabled_at FROM users WHERE username = $1",
    [parsed.data.username],
  );
  const user = rows[0] as
    | { id: string; username: string; role: string; password_hash: string; disabled_at: Date | null }
    | undefined;

  const passwordOk = verifyPassword(parsed.data.password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !passwordOk) {
    return NextResponse.json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, { status: 401 });
  }
  if (user.disabled_at) {
    return NextResponse.json(
      { error: "บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ" },
      { status: 403 },
    );
  }

  // Opportunistic cleanup of expired sessions.
  await pool.query("DELETE FROM sessions WHERE expires_at < now()");

  const { token, expiresAt } = await createSession(Number(user.id));
  const res = NextResponse.json({ ok: true, role: user.role });
  setSessionCookie(res, token, expiresAt);
  return res;
}
