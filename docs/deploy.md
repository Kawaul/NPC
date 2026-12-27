# การติดตั้งบนเซิร์ฟเวอร์จริง (Ubuntu 24.04)

สถาปัตยกรรมเป้าหมาย: **VM Ubuntu 24.04 เครื่องเดียว** (เช่น บน Proxmox/KVM หรือ cloud provider ที่มี Intel/AMD vCPU จริง)
รัน `postgres` + `web` ใน Docker และรัน judge worker เป็น systemd service บน host โดยใช้ `isolate` 2.x

> **ห้ามรัน worker/judge ใน Docker หรือ WSL2** — isolate ต้องใช้ cgroup v2 delegation และ mount namespace ของ host จริง
> หลีกเลี่ยง VM ที่ใช้ CPU emulation (เช่น QEMU TCG) เพราะเวลาไม่นิ่ง

## 0. ขนาดเครื่องที่แนะนำ

| รายการ | ขั้นต่ำ | แนะนำ |
|---|---|---|
| vCPU | 2 | 4 (ให้ judge 3 loop + เหลือให้ web/db 1) |
| RAM | 4 GB | 8 GB |
| ดิสก์ | 30 GB SSD | 40–60 GB SSD |
| OS | Ubuntu 24.04 LTS | Ubuntu 24.04 LTS |

- ตั้ง `NPC_JUDGE_CONCURRENCY = vCPU - 1` (worker ใช้ CPU จริงในการรันโค้ด ไม่ควรให้แย่งกับ web/postgres)
- งบประมาณ 100–150 ผู้เข้าแข่งขันที่ส่งเป็นระยะ: 4 vCPU / 8 GB เพียงพอสำหรับ MVP; วัดโหลดจริงก่อนขยาย
- Oracle Always Free ปัจจุบันเหลือ 2 OCPU / 12 GB (Ampere) — ใช้ได้แต่ concurrency ต่ำ (1–2) และถ้าเป็น ARM ต้อง build isolate เองบน arm64 (มี experimental packages)

## 1. เตรียมเครื่อง

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl git rsync python3

# Docker Engine + compose plugin (ตามเอกสารทางการของ Docker สำหรับ Ubuntu)
# ตรวจว่า daemon ทำงาน: docker info

# Node.js 24 (ตัวอย่างผ่าน NodeSource; หรือใช้ nvm สำหรับ user ที่รัน worker)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # ต้องเป็น v24.x
```

สร้างผู้ใช้ system สำหรับ worker (สคริปต์ install-worker สร้างให้ถ้ายังไม่มี):

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin npc
```

วางโปรเจกต์ที่ `/opt/npc` (หรือที่อื่นแล้วแก้ `REPO_DIR` และ systemd unit):

```bash
sudo mkdir -p /opt/npc && sudo chown "$USER": /opt/npc
git clone <repo-url> /opt/npc
cd /opt/npc
npm ci --no-audit --no-fund
sudo chown -R npc:npc /opt/npc
```

## 2. ตั้งค่า `.env`

```bash
cd /opt/npc
cp .env.example .env
chmod 600 .env
```

แก้ค่าอย่างน้อย:

```ini
DATABASE_URL=postgres://npc:<รหัสผ่าน DB ที่คาดเดายาก>@127.0.0.1:5432/npc
POSTGRES_USER=npc
POSTGRES_PASSWORD=<รหัสผ่าน DB เดียวกัน>
POSTGRES_DB=npc

JUDGE_TOKEN=<สุ่มด้วย: openssl rand -hex 32>
NPC_JUDGE_TOKEN=<ค่าเดียวกับ JUDGE_TOKEN>

COOKIE_SECURE=true
TURNSTILE_SECRET_KEY=<จาก Cloudflare Turnstile>
NEXT_PUBLIC_TURNSTILE_SITE_KEY=<จาก Cloudflare Turnstile>
CLOUDFLARE_TUNNEL_TOKEN=<จาก Cloudflare Zero Trust Tunnel>

NPC_SANDBOX=isolate
NPC_JUDGE_CONCURRENCY=3
```

> Docker compose ใช้ `env_file: ../.env` และแทนค่า `${...}` จาก `--env-file .env`; รัน compose จากรากโปรเจกต์ตามตัวอย่างด้านล่างเสมอ
> worker ไม่ได้อ่าน `.env` (systemd ใช้ `/etc/npc/judge.env` แยกต่างหาก)

## 3. เริ่ม postgres + web

```bash
cd /opt/npc
docker compose --env-file .env -f infra/docker-compose.yml up -d --build postgres web
docker compose --env-file .env -f infra/docker-compose.yml ps
docker compose --env-file .env -f infra/docker-compose.yml logs -f web
```

- `postgres` bind `127.0.0.1:5432`, `web` bind `127.0.0.1:3000`
- ครั้งแรกต้องรัน migration และสร้างข้อมูลเริ่มต้น:

```bash
npm run db:migrate
# สร้างแอดมินคนแรก (รหัสผ่านอย่างน้อย 8 ตัวอักษร):
npm run db:create-user -- --username admin --password '<รหัสผ่านแอดมิน>' --name "Admin" --role admin
# (ทางเลือกสำหรับ demo/dev เท่านั้น) npm run db:seed
```

> `db:migrate`, `db:create-user`, `import-problem` รันบน host ผ่าน `tsx` และอ่าน `DATABASE_URL` จาก `.env` (ชี้ไป `127.0.0.1:5432` ซึ่ง compose เปิดไว้ให้ host)
> ถ้ารัน `db:seed` ต้องสร้าง user `npc` ให้มีสิทธิ์เขียน `/opt/npc/data` (สคริปต์ install-worker จัดการให้)

## 4. ติดตั้ง isolate (บน host)

```bash
sudo bash /opt/npc/infra/judge/install-isolate.sh
```

สคริปต์จะ:

- ติดตั้ง build tools และ headers (`libcap-dev`, `libseccomp-dev`, `libsystemd-dev`)
- clone `https://github.com/ioi/isolate` แล้ว `make isolate isolate-cg-keeper && make install`
  - ติดตั้ง `/usr/local/bin/isolate` (setuid root), `/usr/local/sbin/isolate-cg-keeper`, `/usr/local/etc/isolate`
  - ติดตั้ง unit `isolate.service` และ `isolate.slice` ไปที่ `/usr/local/lib/systemd/system/`
- เปิด `isolate.service` และรัน `isolate-check-environment`

ตรวจสอบเพิ่มเติม:

```bash
systemctl status isolate.service
/usr/local/bin/isolate-check-environment
python3 --version
```

ถ้า `isolate-check-environment` เตือนเรื่อง swap / CPU frequency scaling / ASLR ให้พิจารณาปรับตามคำแนะนำ (โดยเฉพาะเครื่องที่ใช้แข่งขันจริง):

- ปิด swap (`sudo swapoff -a` และลบใน `/etc/fstab`) — memory limit ของ cgroup นับรวม swap ได้ยาก
- ตั้ง CPU governor เป็น `performance` (หรือปิด turbo boost) และ `kernel.randomize_va_space=0` ถ้าต้องการเวลา/หน่วยความจำที่นิ่งขึ้น

## 5. ติดตั้ง judge worker (systemd)

```bash
cd /opt/npc
sudo bash infra/judge/install-worker.sh
sudo nano /etc/npc/judge.env     # ใส่ NPC_JUDGE_TOKEN ให้ตรงกับ JUDGE_TOKEN ใน .env
sudo systemctl start npc-judge
sudo journalctl -u npc-judge -f
```

บันทึกที่ควรมองเห็น:

```
[judge] worker=<hostname>-<pid> api=http://127.0.0.1:3000 sandbox=isolate concurrency=3 problems=/opt/npc/data/problems
```

ต้อง **ไม่มี** บรรทัดเตือน `WARNING: NPC_SANDBOX=direct` บน production

ตรวจว่างานเดินจริง:

1. เข้าเว็บ (ผ่าน tunnel หรือ ssh port-forward ไป `127.0.0.1:3000`) ล็อกอินเป็นผู้แข่งขัน
2. import โจทย์: `npm run import-problem -- problems/sample-a-plus-b` (จาก `/opt/npc`, ด้วย user ที่มีสิทธิ์เขียน `data/problems` — ถ้ารันด้วย root ให้ `chown -R npc:npc /opt/npc/data`)
3. ผูกโจทย์เข้ากับรอบผ่านหน้า `/admin`
4. ส่งโค้ดและดูผลในหน้า `/submissions/<id>`
5. ดู log worker ว่าพิมพ์ผล `AC 100/100`

## 6. นำโจทย์เข้าจริง

- เก็บ problem package (problem.yaml + statement + tests) นอก repo สาธารณะ หรือใน private repo
- คัดลอกขึ้นเซิร์ฟเวอร์ เช่น `/opt/problems-src/<slug>/` แล้วรัน:

```bash
cd /opt/npc
npm run import-problem -- /opt/problems-src/<slug>
sudo chown -R npc:npc /opt/npc/data/problems
```

- ข้อที่ import แล้วจะยังไม่ปรากฏให้ผู้แข่งขันจนกว่าจะผูกกับรอบที่เปิดอยู่ผ่าน `/admin` (หรือ API ของแอดมิน)
- ทดสอบโจทย์ก่อนเปิดรอบด้วยการส่งจากบัญชีแอดมิน (แอดมินส่งได้ตลอดเวลา แม้ไม่มีรอบเปิด)

## 7. Cloudflare Tunnel + Access + Turnstile

1. เพิ่มโดเมน (zone) ใน Cloudflare และชี้ nameservers มาที่ Cloudflare
2. สร้าง Tunnel (Zero Trust → Networks → Tunnels) แบบ `cloudflared` แล้วคัดลอก token ใส่ `CLOUDFLARE_TUNNEL_TOKEN` ใน `.env`
3. ใน Public Hostname ของ tunnel ให้ชี้โดเมน เช่น `judge.example.com` → `http://web:3000` (ชื่อ service ใน compose network คือ `web`)
4. เริ่ม cloudflared:

```bash
docker compose --env-file .env -f infra/docker-compose.yml --profile tunnel up -d
```

5. **Cloudflare Access** (แนะนำมาก): สร้าง Self-hosted application ครอบ `judge.example.com/admin*` และ `judge.example.com/api/admin*` โดยอนุญาตเฉพาะอีเมลผู้จัดงาน (หรือทั้งหมดแล้วเพิ่มนโยบายแยก) — ลดความเสี่ยงหน้าแอดมินหลุด
6. **Turnstile**: สร้าง widget สำหรับโดเมนจริง นำ site key/secret key ใส่ `.env` แล้ว `docker compose ... up -d --build web` ใหม่ (submit site key เป็น build arg ให้แน่ใจว่าตรง)

> ถ้าไม่ใช้ Tunnel และจะเปิดพอร์ต 80/443 เอง ให้ใช้ reverse proxy ที่มี HTTPS (เช่น Caddy/Nginx + Let's Encrypt) และตั้ง `COOKIE_SECURE=true`; อย่าเปิดพอร์ต 3000/5432 สู่อินเทอร์เน็ต

## 8. Firewall และ SSH

```bash
sudo ufw default deny incoming
sudo ufw allow OpenSSH
# ไม่ต้องเปิด 3000/5432/80/443 ถ้าใช้ Cloudflare Tunnel
sudo ufw enable
```

- จำกัด SSH ด้วย key เท่านั้น (`PasswordAuthentication no`) และถ้าเป็นไปได้จำกัด source IP
- ห้ามใช้ Cloudflare Tunnel แทนระบบยืนยันตัวตนของ SSH

## 9. Backup และอัปเดต

- Backup DB: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres pg_dump -U npc npc | gzip > backup-$(date +%F).sql.gz` (ตั้ง cron และเก็บนอกเครื่อง)
- Backup `data/problems` และ `.env` แยก (เข้ารหัส) — ข้อมูลเทสต์อาจกู้จาก problem package ต้นทางได้
- อัปเดตโค้ด: `git pull && npm ci && docker compose ... up -d --build web` และ `sudo systemctl restart npc-judge`
- หลังอัปเดตให้รัน `npm run db:migrate` เสมอ (migration ใหม่จะถูก track ใน `schema_migrations`) แล้ว `sudo systemctl restart npc-judge`
- อัปเดต OS/isolate สม่ำเสมอ (`git -C /opt/isolate-src pull && make && make install` หรือรัน install-isolate ซ้ำ) แล้ว `systemctl restart isolate.service npc-judge`
- ตรวจระบบหลัง deploy/อัปเดต:
  - `npm run smoke -- https://<โดเมน>` — ตรวจหน้าเว็บ/CSP/auth/same-origin (ถ้าเปิด Turnstile ให้ข้ามการทดสอบ login หรือรันกับ `http://127.0.0.1:3000` บน host)
  - `NPC_SMOKE_USER=admin NPC_SMOKE_PASSWORD='<รหัส>' npm run smoke -- http://127.0.0.1:3000` — ตรวจหน้า `/admin` และว่าผู้ใช้ทั่วไปเข้าไม่ได้
  - `COOKIE_SECURE=false NPC_SANDBOX=direct npm run e2e` — เฉพาะ dev/staging ที่มี worker โหมด direct (ห้ามใช้บน production)
- จัดการบัญชีผู้ใช้: ระงับ/เปิดใช้งาน/รีเซ็ตรหัสผ่านได้จากหน้า `/admin` (การระงับจะตัด session เดิมทันทีและเก็บประวัติการส่งไว้) — ตรวจสอบการกระทำย้อนหลังได้ในตาราง "บันทึกการจัดการล่าสุด"
- ล้าง source โค้ดเก่าตามนโยบายความเป็นส่วนตัว: `npm run db:purge-source -- --days 30` (dry-run) แล้วค่อยเพิ่ม `--apply`; `code_runs` ที่เสร็จแล้วถูกลบอัตโนมัติหลัง 7 วันโดย worker

## 10. Troubleshooting

| อาการ | ตรวจสอบ |
|---|---|
| worker ขึ้น `claim failed: fetch failed` | web ไม่ได้รัน/`NPC_API_URL` ผิดพอร์ต |
| worker ขึ้น `HTTP 401` | `NPC_JUDGE_TOKEN` ไม่ตรงกับ `JUDGE_TOKEN` ในเว็บ |
| งานค้าง `queued` ตลอด | worker ไม่ได้รัน, `NPC_PROBLEMS_DIR` ผิด, worker ไม่มีสิทธิ์อ่านไฟล์เทสต์ |
| ผลเป็น `IE` ทุกครั้ง | ดู `compileOutput` และ `journalctl -u npc-judge`; มักเป็น `isolate --init` ล้ม (cgroup v2 / isolate.service / ไม่ได้ setuid) หรือไม่มี `/usr/bin/python3` ใน sandbox |
| โปรแกรมถูก kill ทันที | ตรวจ `isolate.service` (`systemctl status`) และรัน `isolate-check-environment` |
| login ไม่ผ่านแม้รหัสถูก | ตรวจ `TURNSTILE_*`, นาฬิกาเครื่อง, `COOKIE_SECURE` (ถ้าเข้า http localhost ให้ตั้ง `false`) |
| เว็บขึ้น error เชื่อม DB ไม่ได้ | `docker compose ... logs postgres`; `DATABASE_URL` ใน web ถูก override เป็น `postgres` service แล้วหรือยัง |
| สกอร์บอร์ดไม่ขึ้นคะแนน | ต้องมีรอบที่เปิดอยู่ (ไม่ใช่รอบที่หมดเวลา) และ submission ต้อง `status='done'`, `contest_id` ตรงกับรอบ, ส่งภายในช่วงรอบ, เป็นของผู้ใช้ role `contestant` |
| ทดสอบโค้ด (`code_runs`) ค้าง `queued` | worker ไม่ได้รัน/`API` ไม่ถึง; ดู `journalctl -u npc-judge` (คิวทดสอบใช้ worker เดียวกับ submit) |
| CSP บล็อกสคริปต์Turnstile | ตรวจ `Content-Security-Policy` ว่า `script-src`/`frame-src` มี `https://challenges.cloudflare.com` (มีใน `next.config.ts` แล้ว) |

## สิ่งที่ยังต้องทำก่อนใช้งานจริง

- [ ] ทดสอบ end-to-end กับ PostgreSQL + `isolate` จริงบน VM (repo นี้ทดสอบ unit + integration ผ่าน `DirectSandbox` และทดสอบมือกับ PostgreSQL/เว็บ/worker บนเครื่อง dev แล้ว แต่ยังไม่ได้รัน compose/isolate เต็มรูปแบบ)
- [x] ตรวจ `Origin`/same-origin, เพิ่ม CSP (production), ตรวจภาษา/รอบใน API และแยกคะแนนตาม `contest_id` (ดู `docs/security.md`); ระงับ/เปิด/รีเซ็ตรหัสผ่านผู้ใช้ + audit log; สคริปต์ smoke/E2E รันใน CI พร้อม production build และ Docker build
- [ ] ตรวจสอบว่า CSP ไม่ขัดกับ Cloudflare Turnstile/Cloudflare Access บนโดเมนจริง
- [ ] ตั้ง Cloudflare Access หน้าคุม `/admin` และ API หลังบ้าน
- [ ] เปลี่ยน/ลบรหัสผ่าน demo, ไม่รัน `db:seed` บน production
- [ ] Backup อัตโนมัติและซ้อม restore
- [ ] ทดสอบโหลดด้วยจำนวนผู้ใช้เป้าหมาย (100–150) และปรับ `NPC_JUDGE_CONCURRENCY`, `NPC_OUTPUT_LIMIT_KB`, จำนวนเทสต์ต่อข้อ
- [ ] ทบทวน [docs/security.md](security.md) หัวข้อ "สิ่งที่ยังไม่ได้ทำ"
