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
   - บันทึกแถว `submissions` สถานะ `queued` พร้อม `max_score` = ผลรวมคะแนน subtask และ `contest_id` ของรอบที่รับส่ง
- การทดสอบโค้ด (`POST /api/runs`) ใช้กติกาเดียวกัน (login, ภาษาของข้อ, รอบที่เปิดอยู่, ขนาดอินพุต ≤ 20,000 ตัวอักษร)
  แต่เก็บในตาราง `code_runs`, จำกัด cooldown 800 ms ต่อคน, งานค้างต่อคนไม่เกิน 3 งาน, งานค้างทั้งระบบไม่เกิน 20 งาน;
  worker รันด้วย syntax check + sandbox เดียวกันแต่ไม่มี expected output/คะแนน (verdict `OK/CE/RE/TLE/MLE/OLE/IE`);
  ผลลัพธ์เก็บ stdout/stderr/เวลา/หน่วยความจำ และลบงานที่เสร็จแล้วเมื่อเกิน 7 วัน (prune ตอน claim)
2. worker เรียก `POST /api/judge/claim` (long-poll สูงสุด 10 วินาที)
   - เว็บหา stale leases (`status='judging'`/`code_runs.status='running'` และ `lease_expires_at < now()`) แล้ว requeue หรือ mark error ถ้า attempts ครบ 3
   - สลับลำดับการตรวจคิว `submissions` กับ `code_runs` แต่ละรอบ (คิวที่มีงานก่อนหน้าไม่ถาวร) เพื่อไม่ให้คิวใดอด
   - เลือกงาน `submissions` ที่ผู้ใช้มีงานสถานะ `judging` น้อยที่สุดก่อน แล้วจึง FIFO ตาม `created_at, id`
     (คิว `code_runs` เป็น FIFO); อัปเดตเป็น `judging`/`running`, ตั้ง `lease_expires_at`, `attempts += 1`, คืน `{ job, run }`
     โดยมีเพียงตัวใดตัวหนึ่งไม่เป็น null (หรือทั้งคู่ null เมื่อไม่มีงาน)
3. worker ตรวจ syntax (`/usr/bin/python3 -I -B -c "import ast..."`) → ถ้าพลาดตอบ `CE` ทันที
4. worker รันเทสต์ตาม subtask ตามลำดับ; ถ้าเทสต์ใดไม่ `AC` ให้หยุดเฉพาะ subtask นั้น แล้วไป subtask ถัดไป
5. ระหว่างตรวจ worker ส่ง `POST /api/judge/heartbeat` ทุกประมาณ 1/3 ของ lease เพื่อต่ออายุ (ส่ง `submissionId` หรือ `runId` อย่างใดอย่างหนึ่ง)
6. worker ส่ง `POST /api/judge/report` (งานส่ง) หรือ `POST /api/judge/run/report` (ทดสอบโค้ด) พร้อมผล → เว็บอัปเดตแถวและผลรายเทสต์/subtask ใน transaction เดียว
7. หน้า `/submissions/[id]` และหน้าโจทย์ (console) poll API ทุกช่วงสั้นๆ จนกว่าสถานะจะเป็น `done`/`error`

## สถานะของ submission

`queued` → `judging` → `done` (มี verdictเสมอ) หรือ `error` (worker ล้มเหลวครบจำนวนครั้ง; verdict = `IE`)

- ถ้า worker ตายกลางทาง: lease หมดอายุ → กลับเป็น `queued` (attempt ถัดไป) จนครบ `MAX_JUDGE_ATTEMPTS = 3` → `error`/`IE`
- ถ้าไม่มี worker: งานค้างในคิว หน้าเว็บแสดง "รอตรวจ"

## ฐานข้อมูล

ดู `packages/db/sql/001_init.sql` ตารางหลัก:

- `users`, `sessions` (token hash เท่านั้น)
- `contests`, `problems`, `subtasks`, `tests`, `contest_problems`
- `submissions`, `test_results`, `subtask_results`
- `code_runs` (migration `002_code_runs.sql`) — งานทดสอบโค้ด: source/input/ผลลัพธ์/lease/attempts
- `problems.languages TEXT[]` (migration `003_languages_and_indexes.sql`) — รายการภาษาที่ข้อนั้นรองรับ
- `users.disabled_at` + `admin_audit_log` (migration `004_user_disable_and_audit.sql`) — ระงับบัญชีโดยไม่ลบประวัติ และบันทึกการกระทำของแอดมิน (append-only)

index สำคัญ:

- `submissions_queue_idx (status, created_at, id)` — การ claim
- `submissions_one_active_idx (user_id, problem_id) WHERE status IN ('queued','judging')` — กันส่งซ้อนต่อข้อ
- `submissions_user_created_idx` — cooldown และประวัติ
- `submissions_finished_idx (finished_at) WHERE status='done'` / `submissions_contest_done_idx (contest_id, problem_id, user_id) WHERE status='done'` — scoreboard/คะแนนดีที่สุดแยกตามรอบ
- `code_runs_queue_idx (status, created_at, id)`, `code_runs_cleanup_idx (finished_at) WHERE status IN ('done','error')`

การกัน race: การสร้าง submission/run ใช้ transaction + `pg_advisory_xact_lock` ต่อผู้ใช้ (namespace 1001/1002) และล็อกต่อโจทย์
(`hashtextextended(slug, 1003)`) ร่วมกับ `scripts/_import.ts` เพื่อไม่ให้ import เปลี่ยนเทสต์ระหว่างมีงานรอตรวจ/กำลังตรวจ;
การสร้างรอบแข่งขันตรวจช่วงเวลาซ้อนทับและ insert ใน transaction ภายใต้ `pg_advisory_xact_lock(1004)` (`CONTEST_CREATE_LOCK_ID`)

การ import โจทย์เตรียมโฟลเดอร์ทดแทนทั้งหมด (`.import-<slug>-...`) ใน filesystem เดียวกับ `data/problems` แล้วสลับด้วย `rename` กับโฟลเดอร์เดิม (`.backup-...`) ก่อน `COMMIT`; ถ้า `COMMIT` ล้มเหลวจะสลับโฟลเดอร์เดิมกลับและลบโฟลเดอร์ staging ทิ้ง (ดู `scripts/_import.ts`)

## ขนาดและประสิทธิภาพ

- ออกแบบไว้ 100–150 ผู้เข้าแข่งขัน, 3–5 ข้อ, ส่งได้เรื่อยๆ ในเวลาการแข่งขัน
- worker หนึ่ง loop ตรวจทีละเทสต์ตามลำดับ; งานหนึ่งใช้เวลาโดยประมาณ `(#เทสต์ที่รัน) × (เวลาเฉลี่ยของโปรแกรม + overhead ของ isolate)`; โปรแกรมส่วนใหญ่จบเร็วกว่าลิมิตมาก
- `NPC_JUDGE_CONCURRENCY` ควรตั้งเท่ากับจำนวน vCPU ที่เหลือให้ judge อย่างน้อย 1 คอร์ (เช่น VM 4 vCPU → 3) เพราะ isolate ใช้เวลา CPU จริงและ time limit วัดต่อโปรเซส
- คิวอยู่ใน DB จึงสเกล worker แนวนอนได้ในอนาคต ถ้าต้องการหลายเครื่อง (ต้องมี `boxId` ไม่ซ้ำกันต่อ worker; ปัจจุบัน `boxId` = slot 0..concurrency-1 บนเครื่องเดียว)

## จุดต่อขยาย

- **เพิ่มภาษา**: `LanguageAdapter` + ลงทะเบียนใน `apps/judge/src/languages/index.ts` + เพิ่มใน `LANGUAGES`
- **เพิ่ม checker**: เพิ่มชนิดใน `CHECKERS` (`packages/shared/src/verdicts.ts`), schema ของโจทย์, `checkOutput` (`apps/judge/src/checkers/compare.ts`) และ DB check constraint (migration ใหม่)
- **worker หลายเครื่อง**: ปัจจุบัน `boxId` เริ่มที่ 0 ต่อ worker process; ต้องมีที่มาของ box id ที่ไม่ชนกัน (เช่น จาก env/worker index) ก่อนรันสอง worker บนเครื่องเดียวกัน (ปัจจุบัน systemd รันโปรเซสเดียวที่มีหลาย loop จึงไม่ชนกัน)
