export const VERDICTS = ["AC", "WA", "TLE", "MLE", "RE", "CE", "OLE", "IE"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const SUBMISSION_STATUSES = ["queued", "judging", "done", "error"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const CHECKERS = ["exact", "token", "float"] as const;
export type CheckerKind = (typeof CHECKERS)[number];

export const ROLES = ["admin", "contestant"] as const;
export type Role = (typeof ROLES)[number];

export const LANGUAGES = ["python3"] as const;
export type LanguageId = (typeof LANGUAGES)[number];

/** Human-readable labels (Thai UI). */
export const VERDICT_LABELS: Record<Verdict, string> = {
  AC: "ผ่าน",
  WA: "คำตอบผิด",
  TLE: "เกินเวลา",
  MLE: "เกินหน่วยความจำ",
  RE: "Runtime error",
  CE: "Compile error",
  OLE: "Output เกินกำหนด",
  IE: "ข้อผิดพลาดภายใน",
};

export const STATUS_LABELS: Record<SubmissionStatus, string> = {
  queued: "รอตรวจ",
  judging: "กำลังตรวจ",
  done: "ตรวจแล้ว",
  error: "ผิดพลาด",
};

// ---- Operational constants (shared by web + judge) ------------

/** Max source size accepted by the API (characters). */
export const MAX_SOURCE_LENGTH = 100_000;

/** Minimum gap between two submissions from the same user (ms). */
export const SUBMISSION_COOLDOWN_MS = 5_000;

/** Global cap on queued + judging submissions; beyond this the API returns 503. */
export const MAX_PENDING_SUBMISSIONS = 200;

/** How many times a job may be claimed before it is marked as error. */
export const MAX_JUDGE_ATTEMPTS = 3;

/** Session lifetime in seconds (12 hours). */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
