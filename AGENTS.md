# AGENTS.md

แนวทางสำหรับผู้พัฒนาและ AI agents ที่ทำงานใน repository นี้ อ่านไฟล์นี้ก่อนแก้โค้ด

## ภาพรวม

- **NPC** คือ online judge สำหรับแข่งขันเขียนโปรแกรม (Thai UI, IOI-style scoring)
- Stack: TypeScript, npm workspaces, Next.js 16 (App Router) + React 19, PostgreSQL ผ่าน `pg` (ไม่มี ORM), Vitest, `tsx`
- ภาษาโปรแกรมที่รองรับตอนนี้: **Python 3 เท่านั้น** (`python3`) — เพิ่มภาษาใหม่ผ่าน `LanguageAdapter` ใน `apps/judge/src/languages/`
- การให้คะแนน: subtask แบบ all-or-nothing, คะแนนต่อ submission = ผลรวม subtask ที่ผ่านทั้งหมด, คะแนนรวมผู้แข่งขัน = คะแนนดีที่สุดต่อข้อ
- เป้าหมาย deployments: Ubuntu 24.04 VM เครื่องเดียว, `web` + `postgres` ใน Docker, judge worker รันบน host ผ่าน systemd + `isolate` 2.x, เปิดให้เข้าถึงผ่านอินเทอร์เน็ตด้วย Cloudflare Tunnel
- เอกสารและ UI เป็นภาษาไทยเป็นหลัก (คอมเมนต์โค้ด/ชื่อตัวแปร/ข้อความ commit เป็นอังกฤษได้)

## คำสั่งที่ใช้บ่อย

```bash
npm install
npm run typecheck        # tsc ทั้ง root และ apps/web
npm test                 # vitest (รวมเทสต์ที่รัน Python จริงผ่าน DirectSandbox)
npm run check            # typecheck + test
npm run build            # next build (apps/web)
npm run dev              # next dev ที่พอร์ต 3000 (อ่าน .env ที่ root)
npm run judge            # judge worker
npm run db:migrate
npm run db:seed          # demo data — ห้ามใช้บน production
npm run smoke -- <url>   # ตรวจ deployment ผ่าน HTTP (ดู scripts/smoke-test.ts)
npm run e2e              # ส่งคำตอบ/ทดสอบโค้ดกับ worker ที่รันอยู่ (ใช้ demo seed)
npm run db:purge-source -- --days 30 [--apply]
npm run import-problem -- problems/<slug>
```

- ใช้ **npm** (มี `package-lock.json`) ไม่ใช่ pnpm/yarn
- รัน `npm run check` และ `npm run build` ก่อนส่งงาน
- `.env*` ห้าม commit (ยกเว้น `.env.example`), `data/` ห้าม commit
- แก้ schema ฐานข้อมูล: เพิ่มไฟล์ใหม่ใน `packages/db/sql/00N_*.sql` อย่าแก้ไฟล์ migration เดิมที่ commit แล้ว

## ตำแหน่งไฟล์สำคัญ

| เรื่อง | ไฟล์ |
|---|---|
| verdicts, statuses, ค่าคงที่ | `packages/shared/src/verdicts.ts` |
| advisory-lock namespaces (submission/run/import) | `packages/shared/src/locks.ts` |
| protocol ระหว่างเว็บกับ judge (zod) | `packages/shared/src/protocol.ts` |
| scoring / scoreboard | `packages/shared/src/scoring.ts` |
| password/session crypto | `packages/shared/src/crypto.ts` |
| schema `problem.yaml` | `packages/problem-format/src/schema.ts` |
| loader โจทย์ | `packages/problem-format/src/loader.ts` |
| SQL schema / migrations | `packages/db/sql/001_init.sql`, `002_code_runs.sql`, `003_languages_and_indexes.sql`, `004_user_disable_and_audit.sql` |
| import โจทย์ (+ upsert subtask/test) | `scripts/_import.ts` |
| judge config | `apps/judge/src/config.ts` |
| sandbox (isolate / direct) | `apps/judge/src/sandbox/` |
| language adapter (Python) | `apps/judge/src/languages/python.ts` |
| checkers | `apps/judge/src/checkers/compare.ts` |
| logic การตรวจ + scoring + trial `runCode` | `apps/judge/src/runner.ts` |
| worker loop | `apps/judge/src/main.ts`, `apps/judge/src/client.ts` |
| API routes | `apps/web/src/app/api/**/route.ts` |
| same-origin/CSRF helper | `apps/web/src/lib/request-origin.ts` |
| active contest ต่อโจทย์ | `apps/web/src/lib/problem-access.ts` |
| หน้าเว็บ | `apps/web/src/app/**/page.tsx` |
| editor/ทดสอบโค้ด + console | `apps/web/src/components/SubmitForm.tsx` |
| แสดงโจทย์ + ป้องกันคัดลอก | `apps/web/src/components/ProtectedStatement.tsx` |
| auth/session ฝั่งเว็บ | `apps/web/src/lib/auth.ts` |
| admin user actions + audit log | `apps/web/src/app/api/admin/users/**`, `apps/web/src/lib/audit.ts`, `apps/web/src/components/AdminPanel.tsx` |
| security headers / CSP | `apps/web/next.config.ts` |
| compose/systemd | `infra/` |

## กติกาการแก้โค้ด

- **ห้ามใช้ `NPC_SANDBOX=direct` บน production** — มันรันโค้ดผู้ส่งโดยไม่มี sandbox จริง ใช้เฉพาะ dev/test บนเครื่องตัวเอง (โดยเฉพาะ Windows ที่ไม่มี isolate)
- `DirectSandbox` ต้อง scrub path ชั่วคราวออกจาก stderr เสมอ (ผู้ส่งไม่ควรเห็น path ในเครื่อง)
- การเปลี่ยนรูป request/response ของ `/api/judge/*` ต้องแก้ `packages/shared/src/protocol.ts` และทั้งฝั่งเว็บกับ judge พร้อมกัน
- route ของ judge ต้องตรวจ `Authorization: Bearer <JUDGE_TOKEN>` ผ่าน `isJudgeAuthorized` ทุกครั้ง
- route ที่แก้ข้อมูลของผู้ใช้ต้องตรวจ session และ role (`getSessionUser`, `requireAdmin`); cookie-authenticated mutations ต้องเรียก `isSameOriginRequest(req)` และตอบ 403 ถ้าไม่ผ่าน (ดูรายการใน docs/security.md)
- บัญชีที่ถูกระงับ (`users.disabled_at IS NOT NULL`) ต้องถูกตัดสิทธิ์จาก `getSessionUser` และ login; การระงับ/รีเซ็ตรหัสผ่านต้องลบ `sessions` ของผู้ใช้นั้น; แอดมินระงับตัวเองไม่ได้
- การกระทำของแอดมิน (สร้างผู้ใช้/รอบ/ผูกโจทย์, ระงับ/เปิด/รีเซ็ตรหัสผ่าน) ต้องบันทึกใน `admin_audit_log` ผ่าน `logAdminAction` (ใน transaction เดียวกับ action เมื่อทำได้) — ห้ามเก็บรหัสผ่านใน details
- route/page ที่ให้ผู้ใช้เห็นโจทย์ต้องเช็ค active contest ผ่าน `findActiveContestForProblem` (ยกเว้น admin) — ทั้งหน้าโจทย์ หน้าประวัติ และ `/api/submissions`, `/api/runs`
- ภาษาที่ส่งต้องอยู่ใน `problems.languages` ของข้อนั้นและใน `LANGUAGES`; `problem.yaml` schema ใช้ `z.enum(LANGUAGES)`
- คิว/คะแนนต้องแยกตาม `contest_id`; การสร้าง contest ต้องปฏิเสธช่วงเวลาซ้อนทับ; การสร้าง submission/run/import ใช้ advisory locks ตาม `packages/shared/src/locks.ts` (user + problem slug)
- `scripts/_import.ts` ต้องรักษา id ของ subtask/test เดิม (upsert by key), เขียนไฟล์ลง staging directory แล้วสลับกับ backup ก่อน COMMIT (rollback คืนโฟลเดอร์เดิมถ้า COMMIT ล้มเหลว) และปฏิเสธระหว่างมี submission `queued`/`judging`
- SQL ใช้ parameterized queries (`$1`, `$2`, ...) เสมอ ห้ามต่อ string จากผู้ใช้
- หน้าเว็บที่อ่าน cookie/DB ต้องมี `export const dynamic = "force-dynamic"` (Next 16: `params` และ `cookies()` เป็น async)
- UI ภาษาไทย; ข้อความ error ที่ส่งถึงผู้ใช้ควรเป็นภาษาไทย (ยกเว้น log/internal)
- หลีกเลี่ยง dependency ใหม่โดยไม่จำเป็น โดยเฉพาะของที่ต้องเสียเงิน — โปรเจกต์นี้ตั้งใจใช้เฉพาะฟรี/OSS
- อย่าเปลี่ยนข้อตกลงการให้คะแนน (subtask all-or-nothing, หยุดเฉพาะเทสต์ที่เหลือใน subtask ที่พลาด) โดยไม่แก้ docs/scoring.md และเทสต์ใน `apps/judge/src/runner.test.ts`

## การทดสอบ

- `npm test` รัน Vitest: scoring, crypto, problem loader/schema, parse isolate meta, checkers, runner (fake sandbox), trial `runCode` (fake + DirectSandbox), protocol schemas, same-origin helper, Python highlighter
- GitHub Actions CI (`.github/workflows/ci.yml`) ใช้ GitHub-hosted Ubuntu + Python 3 เท่านั้น — ห้ามผูก self-hosted runner กับ repo สาธารณะ; รัน typecheck, unit tests, production build, PostgreSQL service + `db:migrate` + `db:seed`, `npm run smoke` (demo + admin), `npm run e2e` (worker `direct` + admin user actions/audit), และ `docker build` ของ `apps/web/Dockerfile` (job `docker`)
- `npm run e2e` (`scripts/e2e-test.ts`) ต้องมี web + worker รันอยู่และ demo seed; ตรวจ trial run, submission AC 100/100 ครบ 6 เทสต์/2 subtasks, logout, ระงับ/เปิด/รีเซ็ตรหัสผ่าน + audit log
- ส่วนที่ยังไม่มี automated test บนเครื่อง dev: `isolate` 2.x จริง (ต้องรันบน Ubuntu VM) และ Cloudflare Tunnel/Access/Turnstile จริง
- `apps/web/AGENTS.md` ถูกสร้างโดย `next dev`/`next build` (คำแนะนำของ Next 16) — ไม่ต้องแก้เนื้อหา; commit ไว้เพื่อให้ working tree สะอาด

## การเพิ่มภาษาโปรแกรมใหม่

1. สร้าง adapter ใน `apps/judge/src/languages/<lang>.ts` ตาม interface `LanguageAdapter`
   (`id`, `sourceFilename`, `syntaxCheck(sourcePath)`, `run(sourcePath)`, `env`)
2. ลงทะเบียนใน `apps/judge/src/languages/index.ts`
3. เพิ่ม id ใน `LANGUAGES` (`packages/shared/src/verdicts.ts`), UI (`SubmitForm`/หน้าโจทย์) และติดตั้ง compiler/runtime ไว้ในเครื่อง judge
4. เพิ่มเทสต์ (อย่างน้อย argv ของ adapter และ integration ผ่าน DirectSandbox ถ้าเครื่อง dev มี runtime นั้น)

## ข้อควรระวังเรื่อง isolate

- เรียก `isolate` เป็นโปรแกรมภายนอก (setuid root) ไม่ได้ vendor โค้ด; ต้องมี `isolate.service` ทำงานอยู่ (cgroup v2)
- อย่ารัน isolate ใน Docker หรือ WSL2 — ต้องเป็น Linux host/VM จริง
- ใน sandbox ใช้ `/usr/bin/python3 -I -B` เป็นค่าเริ่มต้น; ถ้า path นี้ไม่มีบนเครื่อง ให้แก้ที่ adapter ไม่ใช่ที่ runner
- ดู mapping ของ meta (`status: RE/SG/TO/XX`, `cg-oom-killed`, `exitsig`) ใน `apps/judge/src/sandbox/isolate.ts` และ `meta.ts`

## UI / ข้อความโจทย์

- หน้า `/problems/[slug]` เป็น workspace 3 คอลัมน์ (sidebar ข้อมูลข้อ / โจทย์ Markdown+KaTeX / แผงเขียนโค้ด)
- `SubmitForm` เก็บร่างใน `localStorage` key `npc:draft:v2:<userId>:<problemId>` และส่ง `languages` ที่ข้อนั้นรองรับจาก server
- `ProtectedStatement` ป้องกันคัดลอก/เลือก/คลิกขวาเฉพาะใน `<article>` ของโจทย์ (keydown ต้องไม่บล็อกทั้งหน้า)
- ธีมสว่าง/มืดใช้แอตทริบิวต์ `data-theme` บน `<html>` (ไม่ใช้ dependency ภายนอก)
- ข้อความ error ที่แสดงผู้ใช้เป็นภาษาไทย
