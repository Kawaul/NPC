import { describe, expect, it } from "vitest";
import {
  judgeClaimResponseSchema,
  judgeHeartbeatSchema,
  judgeRunJobSchema,
  judgeRunReportSchema,
} from "./protocol";

describe("judge protocol: trial runs and heartbeats", () => {
  it("accepts a claim response with either a submission job or a trial run", () => {
    expect(judgeClaimResponseSchema.parse({ job: null, run: null })).toEqual({
      job: null,
      run: null,
    });
    const run = judgeRunJobSchema.parse({
      runId: 7,
      language: "python3",
      source: "print(input())",
      input: "42\n",
      timeLimitMs: 2000,
      memoryLimitMb: 256,
    });
    expect(judgeClaimResponseSchema.parse({ job: null, run }).run?.runId).toBe(7);
    const job = {
      submissionId: 9,
      language: "python3",
      source: "print(1)",
      problem: {
        id: 1,
        slug: "sample-a-plus-b",
        title: "A + B",
        timeLimitMs: 2000,
        memoryLimitMb: 256,
        checker: "token",
        floatEpsilon: null,
      },
      subtasks: [],
      attempt: 1,
    };
    expect(judgeClaimResponseSchema.parse({ job, run: null }).job?.submissionId).toBe(9);
    expect(judgeClaimResponseSchema.safeParse({ job, run }).success).toBe(false);
  });

  it("validates trial run reports and caps output sizes", () => {
    const ok = judgeRunReportSchema.safeParse({
      workerId: "w1",
      runId: 3,
      result: {
        verdict: "OK",
        stdout: "hello\n",
        stderr: "",
        timeMs: 12.5,
        memoryKb: 4096,
        compileOutput: null,
      },
    });
    expect(ok.success).toBe(true);
    expect(
      judgeRunReportSchema.safeParse({
        workerId: "w1",
        runId: 3,
        result: {
          verdict: "OK",
          stdout: "x".repeat(200_001),
          stderr: "",
          timeMs: 1,
          memoryKb: 1,
          compileOutput: null,
        },
      }).success,
    ).toBe(false);
  });

  it("requires exactly one of submissionId/runId in heartbeats", () => {
    expect(
      judgeHeartbeatSchema.safeParse({ workerId: "w1", submissionId: 1, leaseSeconds: 90 }).success,
    ).toBe(true);
    expect(
      judgeHeartbeatSchema.safeParse({ workerId: "w1", runId: 2, leaseSeconds: 90 }).success,
    ).toBe(true);
    expect(
      judgeHeartbeatSchema.safeParse({
        workerId: "w1",
        submissionId: 1,
        runId: 2,
        leaseSeconds: 90,
      }).success,
    ).toBe(false);
    expect(judgeHeartbeatSchema.safeParse({ workerId: "w1", leaseSeconds: 90 }).success).toBe(false);
  });
});
