# Judge Protocol (เว็บ ↔ worker)

นิยาม schema ทั้งหมดอยู่ใน `packages/shared/src/protocol.ts` (zod) ทั้งเว็บและ worker ใช้ schema เดียวกัน

## การยืนยันตัวตน

ทุก endpoint ใต้ `/api/judge/*` ต้องมี header:

```
Authorization: Bearer <JUDGE_TOKEN>
```

- ฝั่งเว็บอ่านจาก env `JUDGE_TOKEN`; worker อ่านจาก `NPC_JUDGE_TOKEN` — ต้องเป็นค่าเดียวกัน
- ถ้า `JUDGE_TOKEN` ไม่ได้ตั้งบนเว็บ → ทุกคำขอถูกปฏิเสธ (401)
- เปรียบเทียบแบบ timing-safe (`apps/web/src/lib/judge-auth.ts`)
- endpoint เหล่านี้ไม่ใช้ session cookie และไม่ควรถูกเรียกผ่าน Cloudflare โดยตรง (worker เรียก `http://127.0.0.1:3000`)

## 1) `POST /api/judge/claim`

ขอยงานถัดไป; ถ้าไม่มีงาน เว็บจะ long-poll ไว้สูงสุด **10 วินาที** (poll DB ทุก 400 ms, เช็ค stale lease ทุก 2 วินาที) แล้วตอบ `{ "job": null, "run": null }`

ในแต่ละรอบของ long-poll เว็บจะสลับว่าตรวจคิว `submissions` หรือ `code_runs` ก่อน (เพื่อไม่ให้คิวใดอดถ้าอีกคิวมีงานต่อเนื่อง)
และ prune `code_runs` ที่เสร็จแล้วเกิน `RUN_RETENTION_DAYS` (7 วัน) ทุก 10 นาทีต่อโปรเซส

Request:

```json
{ "workerId": "hostname-1234", "leaseSeconds": 90 }
```

- `workerId`: 1–100 ตัวอักษร (worker ใช้ `<hostname>-<pid>` ถ้าไม่ตั้ง `NPC_WORKER_ID`)
- `leaseSeconds`: 30–600 (worker ใช้ `NPC_LEASE_SECONDS`, ค่าเริ่มต้น 90)

Response (200) — งานตรวจคำตอบ:

```json
{
  "job": {
    "submissionId": 42,
    "language": "python3",
    "source": "a, b = map(int, input().split())\nprint(a + b)\n",
    "problem": {
      "id": 1, "slug": "sample-a-plus-b", "title": "A + B",
      "timeLimitMs": 2000, "memoryLimitMb": 256,
      "checker": "token", "floatEpsilon": null
    },
    "subtasks": [
      { "id": 10, "key": "small", "points": 30, "position": 0,
        "tests": [{ "id": 1, "key": "01", "position": 0 }, "..."] }
    ],
    "attempt": 1
  },
  "run": null
}
```

Response (200) — งานทดสอบโค้ด ("ทดสอบโค้ด", `code_runs`):

```json
{
  "job": null,
  "run": {
    "runId": 7,
    "language": "python3",
    "source": "print(input())\n",
    "input": "42\n",
    "timeLimitMs": 2000,
    "memoryLimitMb": 256
  }
}
```

- มีเพียง `job` หรือ `run` อย่างใดอย่างหนึ่งไม่เป็น `null` (หรือทั้งคู่ `null` เมื่อไม่มีงานภายในเวลา long-poll)
- `run` ไม่มี expected output/checker/คะแนน; worker รัน syntax check + โปรแกรมเดียวด้วย custom input ตาม `timeLimitMs`/`memoryLimitMb` ของโจทย์
- schema: `judgeClaimResponseSchema`, `judgeJobSchema`, `judgeRunJobSchema` (`packages/shared/src/protocol.ts`)

### การเลือกงาน (fairness)

หลักการ:

เรียงตาม:

1. จำนวนงานสถานะ `judging` ปัจจุบันของผู้ใช้เจ้าของงาน (น้อยที่สุดก่อน)
2. `created_at` ของงาน (เก่าสุดก่อน)
3. `id`

ทำให้ผู้ใช้ที่มีงานกำลังตรวจอยู่หลายงานไม่ถูกรุมจนคนอื่นอด
คิว `code_runs` เป็น FIFO ตาม `created_at, id` และถูกตรวจสลับกับคิว `submissions` ในแต่ละรอบของ long-poll

### Stale lease

ก่อนเลือกงาน เว็บจะ:

- `submissions` ที่ `status='judging'` และ `lease_expires_at < now()` → reset กลับเป็น `queued` (เคลียร์ `claimed_by`, `claimed_at`, `lease_expires_at`); ถ้า `attempts >= 3` (`MAX_JUDGE_ATTEMPTS`) → เป็น `error`, `verdict='IE'`, `finished_at=now()`
- `code_runs` ที่ `status='running'` และ `lease_expires_at < now()` → เช่นเดียวกัน (`queued`/`error` + `verdict='IE'`, `error_message='trial run failed after maximum attempts'`)
- การ claim เพิ่ม `attempts` 1 ครั้ง; `started_at` ถูกตั้งครั้งแรกที่ถูก claim

## 2) `POST /api/judge/heartbeat`

ต่ออายุ lease ของ submission หรือ trial run อย่างใดอย่างหนึ่ง

```json
{ "workerId": "hostname-1234", "submissionId": 42, "leaseSeconds": 90 }
```

```json
{ "workerId": "hostname-1234", "runId": 7, "leaseSeconds": 90 }
```

- ต้องมี `submissionId` หรือ `runId` อย่างใดอย่างหนึ่งเท่านั้น (มีทั้งคู่/ไม่มีเลย → 400)
- อัปเดต `lease_expires_at = now() + leaseSeconds` เฉพาะแถวที่ id ตรง, สถานะเป็น `judging` (submission) หรือ `running` (run) และ `claimed_by = workerId`
- ตอบ `{ "ok": true }` (หรือ `false` ถ้าไม่ใช่เจ้าของ/ไม่พบงาน — worker ไม่ถือเป็น fatal)
- worker ส่งทุก `max(1000, leaseSeconds * 1000 / 3)` ms; ถ้าส่งไม่สำเร็จชั่วคราวจะลองใหม่รอบถัดไป

## 3) `POST /api/judge/report`

ส่งผลการตรวจ (เรียกครั้งเดียวเมื่อตรวจเสร็จหรือได้ CE/IE)

```json
{
  "workerId": "hostname-1234",
  "submissionId": 42,
  "result": {
    "verdict": "AC",
    "score": 100,
    "maxScore": 100,
    "timeMs": 123,
    "memoryKb": 12345,
    "compileOutput": null,
    "testResults": [
      { "testId": 1, "verdict": "AC", "timeMs": 12.3, "memoryKb": 8192, "message": null }
    ],
    "subtaskResults": [
      { "subtaskId": 10, "passed": true, "points": 30 }
    ]
  }
}
```

พฤติกรรมฝั่งเว็บ (ทั้งหมดใน transaction เดียว):

- อัปเดต `submissions` เป็น `status='done'`, ตั้ง `verdict`, `score`, `max_score`, `time_ms`, `memory_kb`, `compile_output`, `finished_at=now()`, `lease_expires_at=NULL`
- เงื่อนไข: `id = submissionId AND status='judging' AND claimed_by = workerId`; ถ้าไม่ตรง (เช่น lease หมดอายุและงานถูก requeue ไปแล้ว) → rollback แล้วตอบ **409**
- ลบ `test_results`/`subtask_results` เดิมของ submission แล้วใส่ชุดใหม่; ถ้า `testId`/`subtaskId` ไม่รู้จัก (FK violation) → rollback แล้วตอบ **400**
- `testResults` มีเฉพาะเทสต์ที่รันจริง (subtask ที่ fail อาจมีเพียงเทสต์แรก); `subtaskResults` มีครบทุก subtask ของโจทย์ (ผ่าน/ไม่ผ่าน)

## 4) `POST /api/judge/run/report`

ส่งผลการทดสอบโค้ด (เรียกครั้งเดียวเมื่องานจบ):

```json
{
  "workerId": "hostname-1234",
  "runId": 7,
  "result": {
    "verdict": "OK",
    "stdout": "42\n",
    "stderr": "",
    "timeMs": 12.5,
    "memoryKb": 4096,
    "compileOutput": null
  }
}
```

- `verdict` เป็นหนึ่งใน `OK CE RE TLE MLE OLE IE` (`RUN_VERDICTS`); `stdout` ≤ 200,000 ตัวอักษร, `stderr` ≤ 20,000, `compileOutput` ≤ 8000
- อัปเดต `code_runs` เป็น `status='done'`, ตั้ง `verdict`, `stdout`, `stderr`, `time_ms`, `memory_kb`, `compile_output`, `finished_at=now()`, `lease_expires_at=NULL`
  โดยมีเงื่อนไข `id = runId AND status='running' AND claimed_by = workerId`; ถ้าไม่ตรงตอบ **409**

## การจัดการข้อผิดพลาดฝั่ง worker

- `claim` ล้มเหลว (เน็ตเวิร์ก/5xx): log แล้วรอ `2 × NPC_POLL_INTERVAL_MS` ก่อนลองใหม่
- ตรวจเสร็จแล้ว `report`/`reportRun` ล้มเหลว: log แล้วรอ 1 วินาทีแล้ววนไป `claim` งานถัดไป — งานเดิมจะถูก requeue เมื่อ lease หมดอายุ (และอาจถูกตรวจซ้ำ; ผล report ที่มาช้า/ซ้ำจะถูกปฏิเสธด้วย 409)
- `runCode` จับ error จาก sandbox และคืนผล `IE` (ไม่ throw) เช่นเดียวกับ `judgeSubmission`
- `SIGINT`/`SIGTERM`: หยุดรับงานใหม่ (loop ตรวจ `shouldStop()` หลังจบงานปัจจุบัน) — process ที่สองจะ `exit(1)` ถ้าเกิดซ้ำระหว่างปิด

## ข้อกำหนดของ `JudgeResult` / `JudgeRunResult` (schema)

- `JudgeResult`: `verdict` ต้องเป็นหนึ่งใน `AC WA TLE MLE RE CE OLE IE`; `score`, `maxScore`, `memoryKb` เป็นจำนวนเต็ม ≥ 0; `timeMs` เป็นตัวเลข ≥ 0
- `compileOutput` เป็น string/null ยาว ≤ 8000; `message` ต่อเทสต์ยาว ≤ 500
- `testResults` และ `subtaskResults` ต้องอ้าง id ที่มีอยู่จริงและเป็นของโจทย์ของ submission นั้น
- `JudgeRunResult` (trial run): `verdict` เป็นหนึ่งใน `OK CE RE TLE MLE OLE IE`; `stdout` ≤ 200,000; `stderr` ≤ 20,000; `compileOutput` ≤ 8000/null; `timeMs` ≥ 0; `memoryKb` เป็นจำนวนเต็ม ≥ 0
- `GET /api/runs/[id]` คืน `{ id, status, errorMessage, result }` โดย `result` เป็น `null` จนกว่า `status='done'`; เฉพาะเจ้าของหรือแอดมิน

## การเพิ่มภาษาใหม่ (สรุป)

worker มี `LanguageAdapter` (`apps/judge/src/languages/types.ts`):

```ts
interface LanguageAdapter {
  id: string;                    // เช่น "python3"
  sourceFilename: string;        // เช่น "main.py" (เขียนใน /box)
  syntaxCheck(sourcePath: string): string[];  // argv ภายใน sandbox; path = /box/<sourceFilename>
  run(sourcePath: string): string[];
  env?: Record<string, string>;
}
```

เพิ่มไฟล์ใน `apps/judge/src/languages/`, ลงทะเบียนใน `index.ts`, เพิ่ม id ใน `LANGUAGES` (`packages/shared/src/verdicts.ts`) และใน UI/รายการภาษา
ฝั่งเว็บส่ง source + `language` ตามที่ผู้ใช้เลือก; worker เป็นผู้ตัดสินว่ามี adapter หรือไม่ (ถ้าไม่มี → `IE`)
