import path from "node:path";
import { fileURLToPath } from "node:url";
import type { JudgeJob } from "@npc/shared";
import { describe, expect, it } from "vitest";
import { judgeSubmission, runCode } from "./runner";
import { DirectSandbox } from "./sandbox/direct";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const problemsDir = path.join(repoRoot, "problems");

const job: JudgeJob = {
  submissionId: 99,
  language: "python3",
  source: "a, b = map(int, input().split())\nprint(a + b)\n",
  problem: {
    id: 1,
    slug: "sample-a-plus-b",
    title: "A + B",
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checker: "token",
    floatEpsilon: null,
  },
  subtasks: [
    { id: 10, key: "small", points: 30, position: 0, tests: [
      { id: 1, key: "01", position: 0 },
      { id: 2, key: "02", position: 1 },
      { id: 3, key: "03", position: 2 },
    ]},
    { id: 20, key: "full", points: 70, position: 1, tests: [
      { id: 4, key: "04", position: 0 },
      { id: 5, key: "05", position: 1 },
      { id: 6, key: "06", position: 2 },
    ]},
  ],
  attempt: 1,
};

// Spawns a real Python interpreter through the DirectSandbox (dev mode).
// CI images ship python3; on Windows dev machines it is usually "python".
describe("judgeSubmission + DirectSandbox (real python)", () => {
  const sandbox = new DirectSandbox();

  it("judges a correct Python solution as AC with full score", async () => {
    const result = await judgeSubmission(job, { sandbox, problemsDir });
    expect(result.verdict).toBe("AC");
    expect(result.score).toBe(100);
    expect(result.maxScore).toBe(100);
    expect(result.testResults).toHaveLength(6);
  }, 30_000);

  it("reports CE for a syntax error", async () => {
    const result = await judgeSubmission(
      { ...job, source: "def broken(:\n  pass\n" },
      { sandbox, problemsDir },
    );
    expect(result.verdict).toBe("CE");
    expect(result.score).toBe(0);
    expect(result.testResults).toHaveLength(0);
    // intermediate temp paths must not leak to contestants
    expect(result.compileOutput ?? "").not.toContain("npc-direct-");
  }, 30_000);

  it("reports RE with a helpful message for a runtime error", async () => {
    const result = await judgeSubmission(
      { ...job, source: "a, b = map(int, input().split())\nprint(a // 0)\n" },
      { sandbox, problemsDir },
    );
    expect(result.verdict).toBe("RE");
    expect(result.testResults[0]!.verdict).toBe("RE");
    expect(result.testResults[0]!.message).toContain("ZeroDivisionError");
    expect(result.testResults[0]!.message).not.toContain("npc-direct-");
  }, 30_000);
});

describe("runCode + DirectSandbox (real python)", () => {
  const sandbox = new DirectSandbox();
  const runJob = {
    runId: 1,
    language: "python3",
    source: "a, b = map(int, input().split())\nprint(a + b)\n",
    input: "3 4\n",
    timeLimitMs: 2000,
    memoryLimitMb: 256,
  };

  it("runs code with custom input and returns stdout", async () => {
    const result = await runCode(runJob, { sandbox });
    expect(result.verdict).toBe("OK");
    expect(result.stdout.replace(/\r\n/g, "\n")).toBe("7\n");
    expect(result.compileOutput).toBeNull();
  }, 30_000);

  it("reports CE for a syntax error without leaking temp paths", async () => {
    const result = await runCode({ ...runJob, source: "def broken(:\n  pass\n" }, { sandbox });
    expect(result.verdict).toBe("CE");
    expect(result.compileOutput ?? "").not.toContain("npc-direct-");
  }, 30_000);

  it("reports RE with stderr for a runtime error without leaking temp paths", async () => {
    const result = await runCode({ ...runJob, source: "a, b = map(int, input().split())\nprint(a // 0)\n" }, { sandbox });
    expect(result.verdict).toBe("RE");
    expect(result.stderr).toContain("ZeroDivisionError");
    expect(result.stderr).not.toContain("npc-direct-");
  }, 30_000);
});
