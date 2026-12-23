# NPC — Online Judge

ระบบตัดสินโค้ดสำหรับการแข่งขันเขียนโปรแกรม (online judge) แบบฟรีและโอเพนซอร์ส
ออกแบบสำหรับการแข่งขันขนาดเล็กถึงกลาง (ประเมินไว้ประมาณ 100–150 คนต่อรอบ) บนเครื่องเดียว
รองรับการให้คะแนนแบบ IOI (แบ่ง subtask, ได้คะแนนต่อเมื่อผ่านทุกเทสต์ใน subtask)

> สถานะ: **MVP ที่ใช้งานได้** — ยังต้องทดสอบกับ PostgreSQL/isolate จริงบนเซิร์ฟเวอร์ก่อนใช้งานแข่งขันจริง
> (ดูรายการที่ยังไม่ได้ทำใน [docs/deploy.md](docs/deploy.md#สิ่งที่ยังต้องทำก่อนใช้งานจริง))

## คุณสมบัติ

- หน้าเว็บภาษาไทย: รายการโจทย์, หน้าโจทย์ + ส่งโค้ด, หน้าผลการตรวจ (อัปเดตอัตโนมัติ), สกอร์บอร์ด, หน้าจัดการสำหรับแอดมิน
- ตรวจภาษา Python 3 ผ่าน sandbox [`isolate`](https://github.com/ioi/isolate) 2.x (cgroup v2)
- คิวตรวจใน PostgreSQL (`FOR UPDATE SKIP LOCKED`) — ไม่ต้องใช้ Redis
- ตรวจทีละเทสต์, หยุดเทสต์ที่เหลือใน subtask ที่พลาด, ตรวจต่อ subtask ถัดไป
- Checker: `exact`, `token`, `float`
- นำเข้าโจทย์จากโฟลเดอร์ผ่าน `npm run import-problem`
- ความปลอดภัยพื้นฐาน: สร้างบัญชีโดยแอดมินเท่านั้น, password hash แบบ scrypt, session cookie, rate limit, Cloudflare Turnstile (ไม่บังคับ), Cloudflare Tunnel (ไม่บังคับ)
- Docker Compose สำหรับ `web` + `postgres` (+ `cloudflared`), judge worker รันบน host ผ่าน systemd

## โครงสร้างโปรเจกต์

```
apps/
  web/                  Next.js 16 (App Router) — UI + API routes
  judge/                Judge worker (Node + tsx) + sandbox/adapter/checker
packages/
  shared/               ค่าคงที่, verdicts, protocol (zod), scoring, crypto
  problem-format/       schema ของ problem.yaml และ loader
  db/                   SQL migration + runner (pg)
problems/
  sample-a-plus-b/      ตัวอย่างโจทย์ (statement, problem.yaml, tests)
scripts/                migrate, create-user, import-problem, seed-demo
infra/
  docker-compose.yml    postgres + web + cloudflared
  judge/                systemd unit + สคริปต์ติดตั้ง isolate/worker
docs/                   เอกสารออกแบบและวิธีติดตั้ง
```

## เริ่มต้นพัฒนา (local)

ต้องมี:

- Node.js 24 (ใช้ `npm` workspaces)
- Python 3 บนเครื่อง (สำหรับโหมด dev `NPC_SANDBOX=direct`; บน Windows คำสั่งคือ `python`)
- PostgreSQL 17 (ผ่าน Docker หรือติดตั้งเอง) — ถ้าใช้ Docker ต้องเปิด Docker daemon ไว้

```bash
cp .env.example .env
# แก้ JUDGE_TOKEN / NPC_JUDGE_TOKEN ให้เป็นค่าเดียวกัน (สุ่มด้วย: openssl rand -hex 32)

npm install

# 1) เปิด PostgreSQL (เฉพาะ service postgres)
docker compose --env-file .env -f infra/docker-compose.yml up -d postgres

# 2) สร้างตาราง + ข้อมูล demo (admin/admin12345, demo/demo12345, โจทย์ A + B)
npm run db:migrate
npm run db:seed

# 3) รันเว็บ (terminal 1) และ judge (terminal 2)
npm run dev
npm run judge
```

เปิด http://localhost:3000 เข้าสู่ระบบด้วย `demo` / `demo12345` แล้วส่งโค้ดแก้โจทย์ A + B

> ⚠️ `NPC_SANDBOX=direct` ใน `.env` เป็นโหมดพัฒนาเท่านั้น **ไม่มีการแยก filesystem/network/หน่วยความจำ**
> ห้ามใช้กับเครื่องที่เปิดให้คนนอกเข้าถึงเด็ดขาด บนเซิร์ฟเวอร์จริงต้องใช้ `NPC_SANDBOX=isolate` บน Ubuntu 24.04

### คำสั่งที่มีให้

| คำสั่ง | หน้าที่ |
|---|---|
| `npm run dev` | รันเว็บแบบ dev (อ่าน `.env` ที่รากโปรเจกต์) |
| `npm run build` / `npm start` | build / รันเว็บแบบ production บนเครื่อง |
| `npm run judge` | รัน judge worker (อ่าน `.env`) |
| `npm test` | รัน unit tests (Vitest) |
| `npm run typecheck` | ตรวจ TypeScript ทั้ง workspaces |
| `npm run check` | typecheck + test |
| `npm run db:migrate` | รัน migration |
| `npm run db:create-user -- --username ... --password ... --name ... --role contestant` | สร้างผู้ใช้ |
| `npm run db:seed` | ข้อมูล demo (อย่าใช้กับ production) |
| `npm run import-problem -- <โฟลเดอร์โจทย์>` | นำเข้า/อัปเดตโจทย์ |

## เอกสาร

- [สถาปัตยกรรม](docs/architecture.md)
- [รูปแบบ Problem package](docs/problem-format.md)
- [การให้คะแนนและ verdict](docs/scoring.md)
- [Judge protocol (เว็บ ↔ worker)](docs/judge-protocol.md)
- [ความปลอดภัย](docs/security.md)
- [การติดตั้งบนเซิร์ฟเวอร์จริง (Ubuntu 24.04 + Docker + isolate + Cloudflare)](docs/deploy.md)
- [AGENTS.md](AGENTS.md) — แนวทางสำหรับผู้พัฒนา/เอเจนต์ที่แก้โค้ดนี้

## สิทธิ์การใช้งาน

โค้ดใน repository นี้อยู่ภายใต้ [MIT License](LICENSE) โดยมีข้อสังเกตว่า:

- `isolate` เป็นซอฟต์แวร์แยกต่างหาก (GPL-2.0-or-later) เราเรียกใช้ผ่าน command line ไม่ได้ bundle โค้ดไว้ใน repo
- โจทย์ ข้อความ และข้อมูลเทสต์ใน `problems/` เป็นของผู้อื่น/ผู้สร้างโจทย์ ไม่ได้อยู่ภายใต้ MIT
- ข้อมูลเทสต์จริงและ `.env` ไม่ควรถูก commit (มีใน `.gitignore` แล้ว)
