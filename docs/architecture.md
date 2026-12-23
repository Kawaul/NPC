# สถาปัตยกรรม

## ภาพรวม

```
                  Cloudflare (Tunnel + Access + Turnstile)
                              │  HTTPS
                              ▼
                     ┌──────────────────┐
                     │  web (Next.js)   │  Docker, 127.0.0.1:3000
                     │  UI + REST API   │
                     └───────┬──────────┘
                             │ SQL (pg)
                             ▼
                     ┌──────────────────┐
                     │  postgres:17     │  Docker, 127.0.0.1:5432
                     │  tables + queue  │
                     └───────▲──────────┘
                             │ claim/report/heartbeat (HTTP, Bearer JUDGE_TOKEN)
                     ┌───────┴──────────┐
                     │  judge worker    │  systemd บน host (ไม่ใช่ Docker)
                     │  tsx runner      │  เรียก /usr/local/bin/isolate (setuid root)
                     └───────┬──────────┘
                             │ อ่านไฟล์เทสต์
                     /opt/npc/data/problems/<slug>/tests
```

- **web** – Next.js 16 App Router ทำทั้ง UI (server components) และ API routes (`/api/*`) ในโปรเซสเดียว
- **postgres** – เก็บผู้ใช้, sessions, contests, problems/subtasks/tests, submissions (คิว), ผลตรวจรายเทสต์/subtask
- **judge worker** – long-poll ของานจากเว็บ, รันโค้ดใน `isolate`, ส่งผลกลับ; รันหลาย loop พร้อมกันได้ตาม `NPC_JUDGE_CONCURRENCY`
- **ไม่มี Redis/ORM** – คิวคือตาราง `submissions` ใช้ `FOR UPDATE SKIP LOCKED` และ lease/attempts ในการกู้งานที่ worker ตาย

## การไหลของคำตอบหนึ่งครั้ง

1. ผู้ใช้ส่งโค้ดที่หน้าโจทย์ → `POST /api/submissions`
   - ตรวจ session, Problem ต้องอยู่ในรอบที่เปิดอยู่ (แอดมินส่งได้ตลอด), ภาษา, ขนาดโค้ด ≤ 100,000 ตัวอักษร
   - ตรวจ rate limit: ผู้ใช้ส่งได้ไม่ถี่กว่า 5 วินาที, มีงานค้างต่อ (user, problem) ได้ไม่เกิน 1 งาน (unique partial index), งานค้างทั้งระบบไม่เกิน 200 → 429/503 ตามกรณี
   - บันทึกแถว `submissions` สถานะ `queued` พร้อม `max_score` = ผลรวมคะแนน subtask
2. worker เรียก `POST /api/judge/claim` (long-poll สูงสุด 10 วินาที)
   - เว็บหา stale leases (`status='judging' AND lease_expires_at < now()`) แล้ว requeue หรือ mark error ถ้า attempts ครบ 3
   - เลือกงาน `queued` ที่ผู้ใช้มีงานสถานะ `judging` น้อยที่สุดก่อน แล้วจึง FIFO ตาม `created_at, id`
   - อัปเดตเป็น `judging`, ตั้ง `lease_expires_at`, `attempts += 1`, คืน `JudgeJob` (source + metadata + subtasks/tests)
3. worker ตรวจ syntax (`/usr/bin/python3 -I -B -c "import ast..."`) → ถ้าพลาดตอบ `CE` ทันที
4. worker รันเทสต์ตาม subtask ตามลำดับ; ถ้าเทสต์ใดไม่ `AC` ให้หยุดเฉพาะ subtask นั้น แล้วไป subtask ถัดไป
5. ระหว่างตรวจ worker ส่ง `POST /api/judge/heartbeat` ทุกประมาณ 1/3 ของ lease เพื่อต่ออายุ
6. worker ส่ง `POST /api/judge/report` พร้อมผลทั้งหมด → เว็บอัปเดต `submissions`, ลบ/เขียน `test_results` และ `subtask_results` ใน transaction เดียว
7. หน้า `/submissions/[id]` poll `GET /api/submissions/[id]` ทุก 1.5 วินาทีจนกว่าสถานะจะเป็น `done`/`error`

## สถานะของ submission

`queued` → `judging` → `done` (มี verdictเสมอ) หรือ `error` (worker ล้มเหลวครบจำนวนครั้ง; verdict = `IE`)

- ถ้า worker ตายกลางทาง: lease หมดอายุ → กลับเป็น `queued` (attempt ถัดไป) จนครบ `MAX_JUDGE_ATTEMPTS = 3` → `error`/`IE`
- ถ้าไม่มี worker: งานค้างในคิว หน้าเว็บแสดง "รอตรวจ"

## ฐานข้อมูล

ดู `packages/db/sql/001_init.sql` ตารางหลัก:

- `users`, `sessions` (token hash เท่านั้น)
- `contests`, `problems`, `subtasks`, `tests`, `contest_problems`
- `submissions` — ข้อมูลคำตอบ + สถานะ + ผลรวม + lease (`claimed_by`, `claimed_at`, `lease_expires_at`, `attempts`)
- `test_results`, `subtask_results` — ผลละเอียดต่อ submission

index สำคัญ:

- `submissions_queue_idx (status, created_at, id)` — การ claim
- `submissions_one_active_idx (user_id, problem_id) WHERE status IN ('queued','judging')` — กันส่งซ้อนต่อข้อ
- `submissions_user_created_idx` — cooldown และประวัติ
- `submissions_finished_idx (finished_at) WHERE status='done'` — scoreboard

## ขนาดและประสิทธิภาพ

- ออกแบบไว้ 100–150 ผู้เข้าแข่งขัน, 3–5 ข้อ, ส่งได้เรื่อยๆ ในเวลาการแข่งขัน
- worker หนึ่ง loop ตรวจทีละเทสต์ตามลำดับ; งานหนึ่งใช้เวลาโดยประมาณ `(#เทสต์ที่รัน) × (เวลาเฉลี่ยของโปรแกรม + overhead ของ isolate)`; โปรแกรมส่วนใหญ่จบเร็วกว่าลิมิตมาก
- `NPC_JUDGE_CONCURRENCY` ควรตั้งเท่ากับจำนวน vCPU ที่เหลือให้ judge อย่างน้อย 1 คอร์ (เช่น VM 4 vCPU → 3) เพราะ isolate ใช้เวลา CPU จริงและ time limit วัดต่อโปรเซส
- คิวอยู่ใน DB จึงสเกล worker แนวนอนได้ในอนาคต ถ้าต้องการหลายเครื่อง (ต้องมี `boxId` ไม่ซ้ำกันต่อ worker; ปัจจุบัน `boxId` = slot 0..concurrency-1 บนเครื่องเดียว)

## จุดต่อขยาย

- **เพิ่มภาษา**: `LanguageAdapter` + ลงทะเบียนใน `apps/judge/src/languages/index.ts` + เพิ่มใน `LANGUAGES`
- **เพิ่ม checker**: เพิ่มชนิดใน `CHECKERS` (`packages/shared/src/verdicts.ts`), schema ของโจทย์, `checkOutput` (`apps/judge/src/checkers/compare.ts`) และ DB check constraint (migration ใหม่)
- **worker หลายเครื่อง**: ปัจจุบัน `boxId` เริ่มที่ 0 ต่อ worker process; ต้องมีที่มาของ box id ที่ไม่ชนกัน (เช่น จาก env/worker index) ก่อนรันสอง worker บนเครื่องเดียวกัน (ปัจจุบัน systemd รันโปรเซสเดียวที่มีหลาย loop จึงไม่ชนกัน)
