import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase words separated by hyphens"),
  title: z.string().trim().min(1).max(200),
  startAt: z.string().min(1),
  endAt: z.string().min(1),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "ต้องเป็นแอดมิน" }, { status: 403 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { slug, title } = parsed.data;
  const start = new Date(parsed.data.startAt);
  const end = new Date(parsed.data.endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return NextResponse.json({ error: "วันเวลาไม่ถูกต้อง" }, { status: 400 });
  }
  if (end <= start) {
    return NextResponse.json({ error: "เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม" }, { status: 400 });
  }

  try {
    const res = await getPool().query<{ id: string }>(
      `INSERT INTO contests (slug, title, start_at, end_at)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [slug, title, start, end],
    );
    return NextResponse.json({ id: Number(res.rows[0]!.id) }, { status: 201 });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return NextResponse.json({ error: `มีรอบแข่งขัน slug "${slug}" อยู่แล้ว` }, { status: 409 });
    }
    throw err;
  }
}
