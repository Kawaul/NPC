# ความปลอดภัย

เอกสารนี้อธิบายโมเดลภัยคุกคามและมาตรการที่มีใน NPC — เป็นระบบที่ต้องรันโค้ดของคนแปลกหน้า จึงต้องถือว่า **sandbox และการแยก network สำคัญที่สุด**

## 1. Sandbox (สำคัญที่สุด)

### โหมด production: `isolate` 2.x

- รันบน Linux host/VM จริง (Ubuntu 24.04) ที่มี cgroup v2 และ `isolate.service` ทำงานอยู่
- `/usr/local/bin/isolate` เป็น setuid root (ตามการออกแบบของ isolate) — worker เองรันเป็น user `npc` ไม่มีสิทธิ์ root
- คำสั่งที่ใช้ (`apps/judge/src/sandbox/isolate.ts`):
  - `--cg` เปิด cgroup v2
  - `--time` = `time_limit_ms`, `--extra-time=0.2`, `--wall-time` = `time_limit_ms + NPC_WALL_SLACK_MS`
  - `--cg-mem` = `memory_limit_mb * 1024` KB
  - `--processes` = 32 (ค่าเริ่มต้น), `--open-files=64`
  - `--fsize` = `NPC_OUTPUT_LIMIT_KB + 64` KB กันไฟล์ output บวม
  - `--env` ส่งเฉพาะตัวแปรที่จำเป็น (ไม่มี secret ของ host ติดเข้าไป); `LC_ALL=C.UTF-8`, `PYTHONIOENCODING=utf-8`, `PYTHONDONTWRITEBYTECODE=1`
  - default directory rules ของ isolate: `/box` rw, `/usr`, `/bin`, `/lib*` ro, `/proc` แบบจำกัด, network namespace ว่าง (ไม่มีเน็ต), `/tmp` tmpfs
- หลังรันทุกครั้งมี `--cleanup`; meta file เก็บใน temp dir ของ host แล้วลบทิ้ง
- โปรแกรมรันเป็น user ไม่มีสิทธิ์ (uid ต่อ box id) — ไม่มีสิทธิ์เขียนนอก `/box` หรือ `/tmp` ของตัวเอง
- ตรวจ syntax ของ Python ด้วย `python3 -I -B -c "import ast..."` ใน sandbox เช่นกัน (ไม่ execute โค้ดผู้ใช้)
- output ถูกอ่านเฉพาะเมื่อขนาด ≤ limit; stderr ถูกตัดที่ 4000 ตัวอักษรก่อนเก็บ

### โหมด dev: `direct` (ห้ามใช้จริง)

- `DirectSandbox` รันโค้ดด้วย child process ตรงๆ โดยไม่มี filesystem/network/memory isolation — **อันตราย**
- ตั้งใจให้ใช้เฉพาะเครื่อง dev (รวม Windows ที่ไม่มี isolate) โดยต้องตั้ง `NPC_SANDBOX=direct` เองและมีคำเตือนใน log
- `spawn` ใช้ `shell: false` (argv array), input ส่งทาง stdin, มี wall-clock timeout และ cap output
- path ของ temp dir ถูก scrub ออกจาก stderr (`/box`, `/box/main.py`)

### ข้อจำกัดที่ควรรู้

- isolate ป้องกัน kernel/namespace ได้ระดับหนึ่ง แต่ไม่ใช่ HVF/KVM; ช่องโหว่ kernel เป็นความเสี่ยงที่เหลืออยู่ — ควรอัปเดต Ubuntu และ isolate สม่ำเสมอ, จำกัดสิทธิ์ worker, ไม่รันเว็บแอปอื่นบนเครื่องเดียวกัน
- worker อ่านไฟล์เทสต์จาก host โดยตรง — ผู้ที่แก้ไข `data/problems` หรือเป็น root เครื่อง judge ถือว่าเชื่อถือได้
- ไม่มี disk quota ของ isolate ในโค้ดปัจจุบัน (ใช้ `--fsize` จำกัดขนาดไฟล์ต่อไฟล์แทน) — โปรแกรมอาจสร้างไฟล์เล็กๆ จำนวนมากใน `/box` ได้จนหมด inode; ควรมี `--quota` หรือ tmpfs limit ในอนาคต
- cgroup v2 + isolate ใช้ไม่ได้ใน Docker/WSL2 — ต้องเป็น VM/host จริง

## 2. บัญชีและการยืนยันตัวตน

- **ไม่มี self-registration** — แอดมินสร้างบัญชีผ่านหน้า `/admin` หรือ `npm run db:create-user`
- รหัสผ่านเก็บเป็น hash ด้วย **scrypt** (`node:crypto`, salt สุ่มต่อคน, timing-safe compare) ใน `packages/shared/src/crypto.ts`
- Session: token สุ่ม 32 bytes; เก็บเฉพาะ **SHA-256 hash** ในตาราง `sessions`; cookie `npc_session` เป็น `httpOnly`, `SameSite=Lax`, `Secure` (production ยกเว้นตั้ง `COOKIE_SECURE=false`), อายุ 12 ชั่วโมง
- Login ใช้เวลาเท่ากันทั้งกรณีไม่มี user และรหัสผ่านผิด (verify กับ dummy hash)
- Rate limit login: 600 ครั้ง / 5 นาที ต่อ IP (รองรับผู้แข่งขันจำนวนมากที่ออกเน็ตผ่าน NAT เดียวกัน) และ 10 ครั้ง / 5 นาที ต่อ (IP, ชื่อผู้ใช้) (in-memory, รีเซ็ตเมื่อรีสตาร์ท; เหมาะกับ one process)
- Cloudflare Turnstile: ถ้าตั้ง `TURNSTILE_SECRET_KEY` จะ verify token ทุกครั้งที่ login (server-side ไปที่ siteverify); ถ้าไม่ตั้งจะปิดการตรวจ (dev)
- Logout ลบ session ใน DB และล้าง cookie

### Authorization

- หน้าเว็บที่ต้อง login: `/problems`, `/problems/[slug]`, `/submissions/[id]`, `/scoreboard` และหน้าประวัติ/ทดสอบของข้อ
  (`/problems/[slug]/code` redirect ไปหน้าโจทย์) — ผู้ที่ยังไม่ login ถูก redirect ไป `/login`
- ผู้ใช้ทั่วไปเห็นเฉพาะโจทย์ที่ผูกกับรอบแข่งขันที่กำลังเปิดอยู่ (ทั้งหน้าโจทย์ หน้าประวัติ และ API ที่เกี่ยวข้อง); แอดมินดู/ทดสอบได้ทุกข้อแม้นอกเวลารอบ
- `GET /api/submissions/[id]`: เจ้าของหรือแอดมินเท่านั้น (คนอื่นได้ 404); `GET /api/runs/[id]`: เจ้าของหรือแอดมินเท่านั้น (คนอื่นได้ 404)
- API `/api/admin/*`: ต้องเป็น role `admin` (403)
- บัญชีที่ถูกแอดมินระงับ (`users.disabled_at`) จะถูกตัดออกจากทุก session ทันที (ลบแถว `sessions` + `getSessionUser` กรอง `disabled_at IS NULL`) และเข้าสู่ระบบไม่ได้จนกว่าจะเปิดใช้งาน; แอดมินระงับบัญชีตัวเองไม่ได้
- แอดมินรีเซ็ตรหัสผ่านผู้ใช้ได้ผ่าน `PATCH /api/admin/users/[id]` — ลบ session เดิมทั้งหมดและผู้ใช้ต้องเข้าสู่ระบบใหม่
- การกระทำของแอดมิน (สร้างผู้ใช้/รอบ/ผูกโจทย์/ระงับ/เปิด/รีเซ็ตรหัสผ่าน) ถูกบันทึกใน `admin_audit_log` และแสดง 50 รายการล่าสุดในหน้า `/admin` (ไม่เก็บรหัสผ่านใน log)
- การส่ง/ทดสอบโค้ด: ผู้ใช้ต้อง login; โจทย์ต้องอยู่ในรอบที่เปิดอยู่ (`now()` อยู่ระหว่าง `start_at` และ `end_at`) ยกเว้นแอดมิน;
  ภาษาต้องอยู่ใน `languages` ของข้อนั้นและมี adapter ใน worker
  หน้า `/problems/[slug]` แสดงฟอร์มเฉพาะเมื่อส่งได้และมีภาษาที่รองรับ
- หน้า `/scoreboard` แสดงเฉพาะผู้ใช้ role `contestant` และกรองคะแนนด้วย `contest_id` ของรอบที่เปิดอยู่

### CSRF / same-origin

- Cookie เป็น `SameSite=Lax` และ API ที่แก้ข้อมูลรับเฉพาะ `POST` แบบ JSON (`content-type: application/json`)
- เสริมด้วย `isSameOriginRequest` (`apps/web/src/lib/request-origin.ts`) ทุก route ที่แก้ข้อมูลด้วย cookie
  (`/api/auth/login`, `/api/auth/logout`, `/api/submissions`, `/api/runs`, `/api/admin/*`):
  - ถ้ามี `Origin` ต้องมี host ตรงกับ `Host`/`X-Forwarded-Host` ของคำขอ (รองรับหลาย host ที่ Cloudflare/proxy ส่งมา) และเป็น http/https เท่านั้น
  - ถ้าไม่มี `Origin` แต่มี `Sec-Fetch-Site` ต้องเป็น `same-origin`, `same-site` หรือ `none` (cross-site ถูกปฏิเสธ 403)
  - client ที่ไม่ใช่เบราว์เซอร์และไม่ส่ง header เหล่านี้ (curl, สคริปต์ทดสอบ) ผ่านได้
- ยังไม่มี CSRF token ต่อ session; ถ้าเปิดหลายแอปใต้โดเมนเดียวกันควรเพิ่ม

## 3. การปกป้องข้อมูลและความลับ

- `.env` (มี `JUDGE_TOKEN`, รหัสผ่าน DB, Turnstile secret) ต้องไม่เข้า git — `.gitignore` กันไว้; `.env.example` เป็นค่าตัวอย่างเท่านั้น
- `JUDGE_TOKEN` ต้องสุ่มยาว (แนะนำ 32 bytes hex ขึ้นไป) และเก็บฝั่งเว็บกับ worker เท่านั้น; endpoint `/api/judge/*` ไม่เปิดผ่าน Cloudflare (worker เรียก loopback)
- Postgres และเว็บ bind แค่ `127.0.0.1` ใน compose — ไม่ expose สู่อินเทอร์เน็ต; firewall เปิดเฉพาะ 22 (จำกัด IP) และ 80/443 ถ้าจำเป็น (หรือใช้ tunnel อย่างเดียว)
- `data/problems` (เฉลย/เทสต์) อยู่บน host ไม่ได้อยู่ใน image และไม่ถูกเสิร์ฟผ่าน HTTP; ต้องระวังไม่ให้ test data หลุดในคำถาม/issue สาธารณะ
- ข้อความ error ที่ส่งให้ผู้ใช้: `compileOutput` สำหรับ CE, ข้อความสรุปต่อเทสต์ (ตัดที่ 300 ตัวอักษร), ไม่มี path ภายในหรือ stack trace ของระบบ
- Source code ของผู้ใช้ถูกเก็บใน DB (`submissions.source`, `submissions.compile_output`, `code_runs.source`) — แอดมินและเจ้าของดูได้; `code_runs` ที่เสร็จแล้วถูกลบอัตโนมัติหลัง 7 วันเมื่อ worker เรียก claim
  และ `npm run db:purge-source -- --days N --apply` จะล้าง source/compile output/อินพุต/เอาต์พุตของ submission และ trial run ที่เสร็จแล้วเก่ากว่า N วัน โดยยังคงคะแนน/verdict/ผลรายเทสต์ไว้ (ไม่ใส่ `--apply` เป็น dry-run)
- การนำเข้าโจทย์เขียนไฟล์ลง staging directory ก่อน แล้วสลับโฟลเดอร์กับ backup (`rename` ภายใน filesystem เดียวกัน) ก่อน `COMMIT`; ถ้า `COMMIT` ล้มเหลวจะย้ายโฟลเดอร์เดิมกลับและลบ staging (งาน import ถูกปฏิเสธระหว่างมี submission `queued`/`judging` และล็อกกับตอนสร้าง submission/run)
- ข้อความโจทย์ถูกป้องกันการคัดลอก/เลือก/คลิกขวาในคอมโพเนนต์ `ProtectedStatement` (เฉพาะบริเวณข้อความโจทย์) — เป็นมาตรการฝั่ง client เพื่อลดการคัดลอกไปเครื่องมือภายนอก ไม่สามารถซ่อนข้อความจาก view-source/devtools ได้จริง

## 4. เครือข่าย (อินเทอร์เน็ต-facing)

- แนะนำ Cloudflare Tunnel (`cloudflared`) ไม่ต้องเปิดพอร์ตเว็บออกอินเทอร์เน็ต; ตั้ง Cloudflare Access นำหน้า `/admin` และ `/api/admin/*` (และอาจรวมทุกหน้า) เพื่อเพิ่มชั้นป้องกัน
- ตั้ง WAF/rate limiting ของ Cloudflare เสริมได้; ระบบมี rate limit ในตัวสำหรับ login และการส่ง
- ตั้ง `NEXT_PUBLIC_TURNSTILE_SITE_KEY`/`TURNSTILE_SECRET_KEY` บน production; ถ้าไม่ตั้ง Turnstile จะถูกปิด
- ใช้ HTTPS เท่านั้น (Cloudflare จัดการ) เพื่อให้ cookie `Secure` ทำงาน
- Security headers จาก `next.config.ts`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`
- `Content-Security-Policy` (เฉพาะ `NODE_ENV=production`): `default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`,
  `base-uri 'self'`, `form-action 'self'`; script/style อนุญาต `'self' 'unsafe-inline'` เพราะ Next.js ฝัง inline bootstrap/streaming script
  และ KaTeX/inline style; อนุญาต `https://challenges.cloudflare.com` สำหรับ Turnstile (script/connect/frame) เท่านั้น
  — โหมด dev ไม่ส่ง CSP เพื่อให้ hot reload/React dev ทำงานได้

## 5. การปฏิเสธการให้บริการ (DoS)

- จำกัดขนาด source 100,000 ตัวอักษร, งานค้างต่อคนต่อข้อ 1 งาน, cooldown 5 วินาทีต่อคน, งานค้างทั้งระบบ 200 งาน (เกินได้ 503)
- งานค้างทั้งหมด 200 งาน × เวลาตรวจสูงสุด (number of tests × time limit) เป็นขอบเขตคร่าวๆ ของเวลาที่คิวจะช้าลง — ปรับได้ที่ค่าคงที่ใน `packages/shared/src/verdicts.ts`
- Worker claim ใช้ `SKIP LOCKED` จึงไม่มีสอง worker ได้งานเดียวกัน; การสลับคิกระหว่าง submission กับ trial run ป้องกันคิวหนึ่งอด
- Trial run ("ทดสอบโค้ด"): source ≤ 100,000 ตัวอักษร, custom input ≤ 20,000 ตัวอักษร, cooldown 800 ms ต่อคน,
  งานค้างต่อคนไม่เกิน 3, งานค้างทั้งระบบไม่เกิน 20 (เกินได้ 429/503), output ที่จับต่อครั้งจำกัด 64 KB
- ยังไม่มี rate limit ต่อ IP สำหรับการส่ง/ทดสอบ (มีต่อ user ผ่าน cooldown/advisory lock) — Cloudflare ช่วยได้

## 6. สิ่งที่ยังไม่ได้ทำ (ควรพิจารณาเพิ่มก่อนใช้กับผู้ใช้จำนวนมาก/สาธารณะ)

- [x] ตรวจ `Origin`/same-origin (`isSameOriginRequest`) สำหรับ API ที่แก้ข้อมูล
- [x] Content-Security-Policy (เปิดใน production; ยังต้องมี `'unsafe-inline'` ให้ Next.js/KaTeX)
- [ ] CSRF token ต่อ session (ปัจจุบันอาศัย SameSite=Lax + ตรวจ Origin/Sec-Fetch-Site)
- [ ] จำกัดชนิดไฟล์/ขนาดเทสต์ตอน import และ disk quota ของ sandbox
- [x] ระงับ/เปิดบัญชีและตัด session ทั้งหมด (`users.disabled_at`, `PATCH /api/admin/users/[id]`) — เก็บประวัติคะแนนไว้ ไม่ลบแถวผู้ใช้
- [x] Audit log การกระทำของแอดมิน (`admin_audit_log` + แสดงในหน้า `/admin`)
- [x] ล้าง `code_runs`/source ที่ไม่ใช้แล้วตามนโยบายความเป็นส่วนตัว (`code_runs` ลบอัตโนมัติหลัง 7 วัน; `npm run db:purge-source` สำหรับ source ของ submission/run)
- [ ] ทดสอบเจาะจง (penetration test) ก่อนใช้งานจริงกับผู้เข้าแข่งขันภายนอก
