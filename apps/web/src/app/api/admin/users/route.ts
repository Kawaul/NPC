import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ROLES } from "@npc/shared";
import { hashPassword } from "@npc/shared/crypto";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { logAdminAction } from "@/lib/audit";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]{3,32}$/, "ชื่อผู้ใช้ต้องยาว 3-32 ตัวอักษร (a-z, 0-9, _ . -)"),
  displayName: z.string().trim().min(1, "กรุณากรอกชื่อที่แสดง").max(64, "ชื่อที่แสดงยาวเกินไป"),
  password: z.string().min(8, "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร").max(200, "รหัสผ่านยาวเกินไป"),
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
  const passwordHash = hashPassword(password);

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const res = await client.query<{ id: string }>(
      `INSERT INTO users (username, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [username, displayName, passwordHash, role],
    );
    const id = Number(res.rows[0]!.id);
    await logAdminAction(client, {
      actorUserId: admin.id,
      action: "user.create",
      targetType: "user",
      targetId: id,
      details: { username, role },
    });
    await client.query("COMMIT");
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((err as { code?: string }).code === "23505") {
      return NextResponse.json({ error: `มีชื่อผู้ใช้ "${username}" อยู่แล้ว` }, { status: 409 });
    }
    throw err;
  } finally {
    client.release();
  }
}
