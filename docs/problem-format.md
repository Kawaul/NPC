# รูปแบบ Problem Package

โจทย์หนึ่งข้อคือโฟลเดอร์หนึ่งชุด (ไม่จำเป็นต้องอยู่ใน repo — เทสต์จริงควรเก็บนอก repo สาธารณะ) โครงสร้าง:

```
my-problem/
  problem.yaml
  statement.md
  tests/
    01.in
    01.out
    02.in
    02.out
    ...
```

## `problem.yaml`

```yaml
slug: sample-a-plus-b          # ตัวพิมพ์เล็ก a-z, 0-9 และ - เท่านั้น ใช้เป็นชื่อโฟลเดอร์ข้อมูลเทสต์และ URL
title: A + B                   # ชื่อข้อ (1–200 ตัวอักษร)
time_limit_ms: 2000            # 100–60000 มิลลิวินาที (CPU time ต่อเทสต์)
memory_limit_mb: 256           # 32–4096 MB (ต่อเทสต์)
checker: token                 # exact | token | float (ค่าเริ่มต้น token)
# float_epsilon: 1e-6          # บังคับเมื่อ checker: float (0 < eps ≤ 1)
languages:                     # ค่าเริ่มต้น [python3]
  - python3
subtasks:
  - id: small                  # อักษร ตัวเลข _ - (ห้ามซ้ำ)
    points: 30                 # 1–1000
    tests: ["01", "02", "03"]  # key ของเทสต์ ต้องมีไฟล์ tests/<key>.in และ .out
  - id: full
    points: 70
    tests: ["04", "05", "06"]
```

ข้อจำกัดที่ validator ตรวจ (`packages/problem-format/src/schema.ts`):

- `slug` ไม่ซ้ำในระบบ (upsert ตาม slug)
- `subtask.id` ห้ามซ้ำภายในข้อ; `test key` หนึ่งตัวอยู่ได้ใน subtask เดียวเท่านั้น (ห้ามซ้ำข้าม subtask)
- ทุก subtask ต้องมีอย่างน้อย 1 เทสต์
- แต่ละ test key ต้องมีไฟล์ `<key>.in` และ `<key>.out` อยู่จริง (loader โยน `ProblemFormatError` ถ้าขาด)
- `checker: float` ต้องระบุ `float_epsilon`

- `languages` ต้องเป็นค่าที่อยู่ใน `LANGUAGES` (`packages/shared/src/verdicts.ts`) เท่านั้น และต้องมีอย่างน้อย 1 รายการ (ค่าเริ่มต้น `[python3]`)
  — ระบบบังคับใช้ทั้งตอนส่งคำตอบและทดสอบโค้ด (ต้องมี adapter ใน worker และอยู่ในรายการของข้อนั้น)

## `statement.md`

ข้อความโจทย์ภาษาไทย/อังกฤษแบบ Markdown (รองรับตาราง, โค้ด และสูตรคณิตศาสตร์ผ่าน `remark-math`/`rehype-katex`)
แสดงผ่าน `react-markdown` พร้อมการป้องกันการคัดลอก/เลือกข้อความ (เฉพาะบริเวณข้อความโจทย์ ฝั่ง client)
แนะนำให้ระบุข้อมูลนำเข้า, ข้อมูลส่งออก, ข้อจำกัด, subtask และตัวอย่าง

## เทสต์

- ไฟล์อินพุต/เอาต์พุตเป็น text (UTF-8), ชื่อ `<key>.in` / `<key>.out`
- ไม่มีขีดจำกัดขนาดไฟล์ในตัวระบบ — ระวังอย่าให้ไฟล์ใหญ่เกิน RAM ของ worker (worker อ่านเข้า string)
- เทสต์ถูกคัดลอกไปที่ `<PROBLEMS_DIR>/<slug>/tests/` (ค่าเริ่มต้น `./data/problems` บน host) ตอน import; worker อ่านจากที่นั่น ไม่ได้อ่านจากฐานข้อมูล
  — import ใช้ `PROBLEMS_DIR` ถ้าตั้งไว้ ไม่เช่นนั้นใช้ `NPC_PROBLEMS_DIR` เดียวกับ judge worker (ถ้าไม่ตั้งทั้งคู่เป็น `./data/problems`)

## การนำเข้า / อัปเดต

```bash
npm run import-problem -- path/to/my-problem
```

สิ่งที่เกิดขึ้น (`scripts/_import.ts`):

1. โหลดและ validate package ทั้งหมด (ถ้าผิดจะไม่แตะ DB)
2. เริ่ม transaction + ล็อกต่อโจทย์ด้วย `pg_advisory_xact_lock(hashtextextended(slug, 1003))` (ล็อกเดียวกับตอนสร้าง submission/run)
   และปฏิเสธถ้ามี `submissions` สถานะ `queued`/`judging` ของโจทย์นี้
3. คัดลอกไฟล์เทสต์, `statement.md`, `problem.yaml` ไปที่ `<PROBLEMS_DIR>/<slug>/`
4. upsert `problems` ตาม slug (รวม `languages`) และ upsert `subtasks`/`tests` **ตาม key เดิม** เพื่อรักษา id:
   - subtask/test ที่ยังมีอยู่ในแพ็กเกจถูกอัปเดต points/position/subtask โดยไม่เปลี่ยน id → ผลรายเทสต์/subtask ของ submission เดิมยังอ่านได้
   - subtask/test ที่ถูกลบออกจากแพ็กเกจจะถูกลบ (cascade เฉพาะผลของรายการนั้น)
5. หลัง commit ลบไฟล์ `.in/.out` ที่ไม่ใช้แล้วใน `<PROBLEMS_DIR>/<slug>/tests`

> ถ้าจะผูกเข้าสู่รอบแข่งขัน ให้ใช้หน้า `/admin` (หรือ API `POST /api/admin/contests/:id/problems`)
> ระหว่างมีงานรอตรวจ/กำลังตรวจอยู่ การ import จะถูกปฏิเสธ — ควร import/แก้โจทย์ก่อนเปิดรอบ หรือรอคิวว่างก่อน

## Checker

โค้ดอยู่ที่ `apps/judge/src/checkers/compare.ts` เปรียบเทียบ stdout ของโปรแกรมกับไฟล์ `.out`:

| checker | หลักการ |
|---|---|
| `exact` | normalize `\r\n`/`\r` → `\n`, ตัด whitespace ท้ายเอาต์พุต แล้วต้องเท่ากันทุกไบต์ |
| `token` | แบ่งเป็น token ด้วย whitespace (ช่องว่าง/ขึ้นบรรทัดใหม่)/ช่องว่างหัวท้ายไม่มีผล จำนวนและค่าของ token ต้องตรงกันทุกตัว |
| `float` | แบ่ง token; ถ้าทั้งคู่เป็นตัวเลข finite ให้ผ่านเมื่อ `abs(actual - expected) <= eps * max(1, abs(expected))`; ถ้าไม่ใช่ตัวเลขให้เทียบ string ตรงตัว |

ทุก checker ใช้ผลลัพธ์เมื่อโปรแกรมจบปกติ (exit code 0) เท่านั้น; ถ้า exit ไม่ใช่ 0 จะเป็น `RE` ก่อนโดยไม่เรียก checker

## ตัวอย่าง

ดู `problems/sample-a-plus-b/` — 2 subtasks (30 + 70 คะแนน), 6 เทสต์, checker `token`, time 2 วินาที, memory 256 MB
