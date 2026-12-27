import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hashPassword } from "@npc/shared/crypto";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { logAdminAction } from "@/lib/audit";
import { isSameOriginRequest } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    action: z.enum(["disable", "enable", "reset-password"], {
      error: "คำสั่งไม่ถูกต้อง",
    }),
    password: z.string().max(200, "รหัสผ่านยาวเกินไป").optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action === "reset-password" && (!value.password || value.password.length < 8)) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร",
      });
    }
  });

interface TargetUserRow {
  id: string;
  username: string;
  role: string;
  disabled_at: Date | null;
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "คำขอต้องมาจากหน้าเว็บนี้เท่านั้น" }, { status: 403 });
  }
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "ต้องเป็นแอดมิน" }, { status: 403 });

  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "ไม่พบผู้ใช้นี้" }, { status: 404 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { action, password } = parsed.data;

  const newPasswordHash = action === "reset-password" ? hashPassword(password!) : null;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const targetRes = await client.query<TargetUserRow>(
      `SELECT id, username, role, disabled_at
       FROM users WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const target = targetRes.rows[0];
    if (!target) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "ไม่พบผู้ใช้นี้" }, { status: 404 });
    }

    if (action === "disable" && id === admin.id) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "ไม่สามารถระงับบัญชีของตัวเองได้" },
        { status: 400 },
      );
    }

    if (action === "disable") {
      if (!target.disabled_at) {
        await client.query("UPDATE users SET disabled_at = now() WHERE id = $1", [id]);
        await client.query("DELETE FROM sessions WHERE user_id = $1", [id]);
        await logAdminAction(client, {
          actorUserId: admin.id,
          action: "user.disable",
          targetType: "user",
          targetId: id,
          details: { username: target.username },
        });
      }
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, disabled: true });
    }

    if (action === "enable") {
      if (target.disabled_at) {
        await client.query("UPDATE users SET disabled_at = NULL WHERE id = $1", [id]);
        await logAdminAction(client, {
          actorUserId: admin.id,
          action: "user.enable",
          targetType: "user",
          targetId: id,
          details: { username: target.username },
        });
      }
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, disabled: false });
    }

    await client.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      id,
      newPasswordHash,
    ]);
    await client.query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await logAdminAction(client, {
      actorUserId: admin.id,
      action: "user.reset_password",
      targetType: "user",
      targetId: id,
      details: { username: target.username },
    });
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
