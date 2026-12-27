import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ROLES } from "@npc/shared";
import { hashPassword } from "@npc/shared/crypto";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  username: z.string().trim().regex(/^[A-Za-z0-9_.-]{3,32}$/, "username must be 3-32 chars (letters, digits, _ . -)"),
  displayName: z.string().trim().min(1).max(64),
  password: z.string().min(8, "password must be at least 8 characters").max(200),
  role: z.enum(ROLES),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "คำขอต้องมาจากหน้าเว็บนี้เท่านั้น" }, { status: 403 });
  }
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "ต้องเป็นแอดมิน" }, { status: 403 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { username, displayName, password, role } = parsed.data;

  try {
    const res = await getPool().query<{ id: string }>(
      `INSERT INTO users (username, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [username, displayName, hashPassword(password), role],
    );
    return NextResponse.json({ id: Number(res.rows[0]!.id) }, { status: 201 });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return NextResponse.json({ error: `มีชื่อผู้ใช้ "${username}" อยู่แล้ว` }, { status: 409 });
    }
    throw err;
  }
}
