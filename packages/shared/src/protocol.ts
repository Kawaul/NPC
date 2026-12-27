import { z } from "zod";
import { CHECKERS, MAX_RUN_INPUT_LENGTH, RUN_VERDICTS, VERDICTS } from "./verdicts";

// ---- Judge <-> API protocol -----------------------------------

export const judgeClaimRequestSchema = z.object({
  workerId: z.string().min(1).max(100),
  leaseSeconds: z.number().int().min(30).max(600).default(90),
});
export type JudgeClaimRequest = z.infer<typeof judgeClaimRequestSchema>;

export const judgeTestSchema = z.object({
  id: z.number().int().positive(),
  key: z.string().min(1),
  position: z.number().int().nonnegative(),
});

export const judgeSubtaskSchema = z.object({
  id: z.number().int().positive(),
  key: z.string().min(1),
  points: z.number().int().nonnegative(),
  position: z.number().int().nonnegative(),
  tests: z.array(judgeTestSchema),
});

export const judgeProblemSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  title: z.string().min(1),
  timeLimitMs: z.number().int().positive(),
  memoryLimitMb: z.number().int().positive(),
  checker: z.enum(CHECKERS),
  floatEpsilon: z.number().positive().nullable(),
});

export const judgeJobSchema = z.object({
  submissionId: z.number().int().positive(),
  language: z.string().min(1),
  source: z.string(),
  problem: judgeProblemSchema,
  subtasks: z.array(judgeSubtaskSchema),
  attempt: z.number().int().positive(),
});
export type JudgeJob = z.infer<typeof judgeJobSchema>;

// ---- Trial code runs ("ทดสอบโค้ด") ---------------------------

export const judgeRunJobSchema = z.object({
  runId: z.number().int().positive(),
  language: z.string().min(1),
  source: z.string(),
  input: z.string().max(MAX_RUN_INPUT_LENGTH),
  timeLimitMs: z.number().int().positive(),
  memoryLimitMb: z.number().int().positive(),
});
export type JudgeRunJob = z.infer<typeof judgeRunJobSchema>;

export const judgeRunResultSchema = z.object({
  verdict: z.enum(RUN_VERDICTS),
  stdout: z.string().max(200_000),
  stderr: z.string().max(20_000),
  timeMs: z.number().nonnegative(),
  memoryKb: z.number().int().nonnegative(),
  compileOutput: z.string().max(8000).nullable(),
});
export type JudgeRunResult = z.infer<typeof judgeRunResultSchema>;

export const judgeRunReportSchema = z.object({
  workerId: z.string().min(1).max(100),
  runId: z.number().int().positive(),
  result: judgeRunResultSchema,
});
export type JudgeRunReport = z.infer<typeof judgeRunReportSchema>;

export const judgeClaimResponseSchema = z
  .object({
    job: judgeJobSchema.nullable(),
    run: judgeRunJobSchema.nullable(),
  })
  .refine((v) => !(v.job && v.run), {
    message: "claim response cannot contain both job and run",
  });

export const judgeTestResultSchema = z.object({
  testId: z.number().int().positive(),
  verdict: z.enum(VERDICTS),
  timeMs: z.number().nonnegative(),
  memoryKb: z.number().int().nonnegative(),
  message: z.string().max(500).nullable(),
});
export type JudgeTestResult = z.infer<typeof judgeTestResultSchema>;

export const judgeSubtaskResultSchema = z.object({
  subtaskId: z.number().int().positive(),
  passed: z.boolean(),
  points: z.number().int().nonnegative(),
});
export type JudgeSubtaskResult = z.infer<typeof judgeSubtaskResultSchema>;

export const judgeResultSchema = z.object({
  verdict: z.enum(VERDICTS),
  score: z.number().int().nonnegative(),
  maxScore: z.number().int().nonnegative(),
  timeMs: z.number().nonnegative(),
  memoryKb: z.number().int().nonnegative(),
  compileOutput: z.string().max(8000).nullable(),
  testResults: z.array(judgeTestResultSchema),
  subtaskResults: z.array(judgeSubtaskResultSchema),
});
export type JudgeResult = z.infer<typeof judgeResultSchema>;

export const judgeReportSchema = z.object({
  workerId: z.string().min(1).max(100),
  submissionId: z.number().int().positive(),
  result: judgeResultSchema,
});
export type JudgeReport = z.infer<typeof judgeReportSchema>;

export const judgeHeartbeatSchema = z
  .object({
    workerId: z.string().min(1).max(100),
    submissionId: z.number().int().positive().optional(),
    runId: z.number().int().positive().optional(),
    leaseSeconds: z.number().int().min(30).max(600).default(90),
  })
  .refine(
    (v) => (v.submissionId === undefined ? 0 : 1) + (v.runId === undefined ? 0 : 1) === 1,
    { message: "provide exactly one of submissionId or runId" },
  );
export type JudgeHeartbeat = z.infer<typeof judgeHeartbeatSchema>;
