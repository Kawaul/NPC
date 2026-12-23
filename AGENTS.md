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
| protocol ระหว่างเว็บกับ judge (zod) | `packages/shared/src/protocol.ts` |
| scoring / scoreboard | `packages/shared/src/scoring.ts` |
| password/session crypto | `packages/shared/src/crypto.ts` |
| schema `problem.yaml` | `packages/problem-format/src/schema.ts` |
| loader โจทย์ | `packages/problem-format/src/loader.ts` |
| SQL schema | `packages/db/sql/001_init.sql` |
| judge config | `apps/judge/src/config.ts` |
| sandbox (isolate / direct) | `apps/judge/src/sandbox/` |
| language adapter (Python) | `apps/judge/src/languages/python.ts` |
| checkers | `apps/judge/src/checkers/compare.ts` |
| logic การตรวจ + scoring | `apps/judge/src/runner.ts` |
| worker loop | `apps/judge/src/main.ts`, `apps/judge/src/client.ts` |
| API routes | `apps/web/src/app/api/**/route.ts` |
| หน้าเว็บ | `apps/web/src/app/**/page.tsx` |
| auth/session ฝั่งเว็บ | `apps/web/src/lib/auth.ts` |
| compose/systemd | `infra/` |

## กติกาการแก้โค้ด

- **ห้ามใช้ `NPC_SANDBOX=direct` บน production** — มันรันโค้ดผู้ส่งโดยไม่มี sandbox จริง ใช้เฉพาะ dev/test บนเครื่องตัวเอง (โดยเฉพาะ Windows ที่ไม่มี isolate)
- `DirectSandbox` ต้อง scrub path ชั่วคราวออกจาก stderr เสมอ (ผู้ส่งไม่ควรเห็น path ในเครื่อง)
- การเปลี่ยนรูป request/response ของ `/api/judge/*` ต้องแก้ `packages/shared/src/protocol.ts` และทั้งฝั่งเว็บกับ judge พร้อมกัน
- route ของ judge ต้องตรวจ `Authorization: Bearer <JUDGE_TOKEN>` ผ่าน `isJudgeAuthorized` ทุกครั้ง
- route ที่แก้ข้อมูลของผู้ใช้ต้องตรวจ session และ role (`getSessionUser`, `requireAdmin`)
- SQL ใช้ parameterized queries (`$1`, `$2`, ...) เสมอ ห้ามต่อ string จากผู้ใช้
- หน้าเว็บที่อ่าน cookie/DB ต้องมี `export const dynamic = "force-dynamic"` (Next 16: `params` และ `cookies()` เป็น async)
- UI ภาษาไทย; ข้อความ error ที่ส่งถึงผู้ใช้ควรเป็นภาษาไทย (ยกเว้น log/internal)
- หลีกเลี่ยง dependency ใหม่โดยไม่จำเป็น โดยเฉพาะของที่ต้องเสียเงิน — โปรเจกต์นี้ตั้งใจใช้เฉพาะฟรี/OSS
- อย่าเปลี่ยนข้อตกลงการให้คะแนน (subtask all-or-nothing, หยุดเฉพาะเทสต์ที่เหลือใน subtask ที่พลาด) โดยไม่แก้ docs/scoring.md และเทสต์ใน `apps/judge/src/runner.test.ts`

## การทดสอบ

- `npm test` รัน Vitest: scoring, crypto, problem loader, parse isolate meta, checkers, runner (fake sandbox), และ integration test ที่รัน Python จริงผ่าน `DirectSandbox` (`runner.direct.test.ts`)
- CI ใช้ GitHub-hosted runner (Ubuntu + Python 3) เท่านั้น — ห้ามผูก self-hosted runner กับ repo สาธารณะ
- ส่วนที่ยังไม่มี automated test: API routes ของ Next (ต้องมี PostgreSQL) — ทดสอบมือก่อน release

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
