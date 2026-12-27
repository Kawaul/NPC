# การให้คะแนนและ Verdict

## Verdict

รหัส verdict (`packages/shared/src/verdicts.ts`):

| รหัส | ความหมาย (ไทย) | เกิดเมื่อ |
|---|---|---|
| `AC` | ผ่าน | โปรแกรมจบปกติ (exit 0) และ checker ผ่านทุกเทสต์ของทุก subtask |
| `WA` | คำตอบผิด | จบปกติแต่ checker ไม่ผ่าน |
| `TLE` | เกินเวลา | CPU time เกิน `time_limit_ms` (isolate status `TO`) หรือ wall clock เกิน `time_limit_ms + NPC_WALL_SLACK_MS` |
| `MLE` | เกินหน่วยความจำ | cgroup OOM kill (`cg-oom-killed`) หรือถูก kill ด้วย SIGKILL/SIGSEGV ขณะใช้ memory ใกล้ขีดจำกัด |
| `RE` | Runtime error | exit code ไม่ใช่ 0 (`status: RE`) หรือตายด้วยสัญญาณอื่น (`status: SG`) |
| `CE` | Compile error | ขั้นตอน syntax check ของภาษานั้นล้มเหลว (สำหรับ Python: `ast.parse` ไม่ผ่าน) — ไม่รันเทสต์ใดเลย |
| `OLE` | Output เกินกำหนด | ไฟล์ output ใหญ่เกิน `NPC_OUTPUT_LIMIT_KB` หรือถูก SIGXFSZ (signal 25) |
| `IE` | ข้อผิดพลาดภายใน | ข้อผิดพลาดของ sandbox/ระบบ, ภาษาที่ไม่รองรับ, worker ล้มเหลวครบจำนวนครั้ง |

สถานะภายในของ submission: `queued` (รอตรวจ) → `judging` (กำลังตรวจ) → `done` (ตรวจแล้ว) หรือ `error` (ผิดพลาด)

## การให้คะแนนแบบ IOI (subtask)

- ข้อหนึ่งแบ่งเป็น subtask แต่ละ subtask มีคะแนน (`points`) และรายการเทสต์
- เทสต์ใน subtask ตรวจตามลำดับ (`position`)
- ถ้าเทสต์ใดใน subtask ไม่ผ่าน (`verdict != AC`) → **หยุดตรวจเทสต์ที่เหลือของ subtask นั้น** (ไม่รัน) และ subtask นั้นได้ **0 คะแนน**
- ถ้าผ่านทุกเทสต์ใน subtask → ได้คะแนนเต็มของ subtask นั้น
- **subtask ถัดไปยังตรวจต่อ** (ผู้ส่งอาจได้คะแนนจาก subtask หลังแม้ subtask แรกพลาด)
- คะแนนของ submission = ผลรวมคะแนนของ subtask ที่ผ่านทั้งหมด (`scoreSubtasks`)
- `score` และ `maxScore` เป็นจำนวนเต็ม (system ใช้ `INTEGER`)

## Verdict รวมของ submission

ลำดับความสำคัญ (`overallVerdict`):

1. ถ้า syntax check ล้มเหลว → `CE` เสมอ (ไม่มี test results)
2. ถ้าทุก subtask ผ่าน → `AC`
3. ไม่อย่างนั้น → verdict ของ **เทสต์แรกที่ fail ในลำดับการรัน** (เช่น ถ้าเทสต์แรก fail ด้วย `WA` แต่ subtask หลัง fail ด้วย `TLE` → verdict รวมเป็น `WA`)

เวลาและหน่วยความจำที่แสดงของ submission (`timeMs`, `memoryKb`) = ค่าสูงสุดจากเทสต์ที่รันจริง (ไม่รวม syntax check)
ในกรณี `CE`/error จะเป็น 0

## สกอร์บอร์ด

สร้างจาก `buildScoreboard` (`packages/shared/src/scoring.ts`) โดยหน้า `/scoreboard` ดึงข้อมูลของรอบที่เปิดอยู่:

- คะแนนต่อข้อของผู้แข่งขัน = **คะแนนดีที่สุด** ในบรรดา submission สถานะ `done` ของข้อนั้นที่ส่งในรอบ (`contest_id` ตรงกับรอบ และ `created_at` อยู่ใน `[start_at, end_at)`)
- คะแนนรวม = ผลรวมคะแนนดีที่สุดของทุกข้อในรอบ
- `lastImprovementAt` = เวลาที่ตรวจเสร็จ (`finished_at`) ของ submission ล่าสุดที่ทำให้คะแนนรวมของผู้แข่งขัน **เพิ่มขึ้น**
- การเรียงอันดับ: คะแนนรวมมากกว่าก่อน; ถ้าเท่ากันใช้ `lastImprovementAt` ที่เร็วกว่า (คนที่ทำคะแนนถึงระดับนั้นได้ก่อนได้อันดับดีกว่า); ถ้ายังเท่ากันเรียงตาม username
- อันดับ: ผู้ที่มีคะแนนรวมและ `lastImprovementAt` เท่ากันทุกประการได้อันดับร่วมกัน (competition ranking: 1, 1, 3, ...)
- แสดงเฉพาะผู้ใช้ role `contestant` (แอดมินที่ฝึกทำไม่ปรากฏบนสกอร์บอร์ด)

> หมายเหตุ: หน้า `/scoreboard` กรองด้วย `contest_id` ของรอบที่เปิดอยู่ ร่วมกับ `created_at` ที่อยู่ในช่วงรอบ
> (งานที่ส่งทันเวลารอบแต่ตรวจเสร็จหลังจบรอบยังนับคะแนน) และ `/problems` แสดงคะแนนดีที่สุดเฉพาะของรอบนั้น
> ส่วนหน้าประวัติ `/problems/[slug]/submissions` ของผู้แข่งขันแสดงเฉพาะงานส่งในรอบที่เปิดอยู่ (แอดมินนอกเวลารอบเห็นทั้งหมด)
> — การสร้างรอบใหม่จะถูกปฏิเสธถ้าช่วงเวลาซ้อนทับกับรอบเดิม (ตรวจ+insert ภายใต้ advisory lock) เพื่อไม่ให้โจทย์ซ้ำกันกำกวม

## ตัวอย่าง

โจทย์ A + B: subtask `small` 30 คะแนน (เทสต์ 01–03), `full` 70 คะแนน (เทสต์ 04–06)

- โค้ดตอบถูกเฉพาะจำนวนบวก: ผ่าน 01–03 → 30 คะแนน; เทสต์ 04 (มีจำนวนลบ) WA → หยุด subtask `full` → verdict รวม `WA`, คะแนน 30/100
- โค้ด TLE ที่เทสต์ 01 แต่ตอบถูกที่เหลือ: subtask `small` fail (0), subtask `full` ผ่าน (70) → verdict รวม `TLE`, คะแนน 70/100
