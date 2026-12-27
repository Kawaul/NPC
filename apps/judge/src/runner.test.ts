import path from "node:path";
import { fileURLToPath } from "node:url";
import type { JudgeJob, JudgeRunJob } from "@npc/shared";
import { describe, expect, it } from "vitest";
import { judgeSubmission, runCode } from "./runner";
import type { ExecuteResult, ExecuteSpec, Sandbox } from "./sandbox/types";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const problemsDir = path.join(repoRoot, "problems");

/**
 * Tiny fake sandbox for unit tests. It "interprets" test sources:
 *  - "SYNTAX_ERROR"        -> syntax check fails
 *  - "add"                 -> prints a + b
 *  - "add-small"           -> prints a + b only when both >= 0, else prints 0
 *  - "tle-on-1-2"          -> time limit on input "1 2", otherwise prints a + b
 *  - "mle" / "re" / "ole"  -> memory limit / runtime error / output limit
 */
class FakeSandbox implements Sandbox {
  readonly name = "fake";
  calls: ExecuteSpec[] = [];

  async execute(spec: ExecuteSpec): Promise<ExecuteResult> {
    this.calls.push(spec);
    const base: ExecuteResult = {
      outcome: "ok",
      exitCode: 0,
      signal: null,
      timeMs: 10,
      wallTimeMs: 12,
      memoryKb: 4096,
      stdout: "",
      stderr: "",
      message: null,
    };
    const isSyntaxCheck = spec.argv.includes("-c");
    if (isSyntaxCheck) {
      if (spec.source.includes("SYNTAX_ERROR")) {
        return { ...base, outcome: "runtime_error", exitCode: 1, stderr: "SyntaxError: invalid syntax" };
      }
      return base;
    }
    if (spec.source === "mle") return { ...base, outcome: "memory_limit", memoryKb: spec.limits.memoryKb };
    if (spec.source === "re") return { ...base, outcome: "runtime_error", exitCode: 1, stderr: "Traceback...\nZeroDivisionError: division by zero\n" };
    if (spec.source === "ole") return { ...base, outcome: "output_limit" };
    if (spec.source === "tle-on-1-2" && spec.stdin.trim() === "1 2") {
      return { ...base, outcome: "time_limit", timeMs: spec.limits.timeLimitMs, stdout: "" };
    }
    const [a, b] = spec.stdin.trim().split(/\s+/).map(Number);
    if (spec.source === "add-small" && (a! < 0 || b! < 0)) {
      return { ...base, stdout: "0\n" };
    }
    return { ...base, stdout: `${a! + b!}\n` };
  }
}

const job: JudgeJob = {
  submissionId: 1,
  language: "python3",
  source: "add",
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

describe("judgeSubmission", () => {
  it("awards full score and AC for a correct solution", async () => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, source: "add" }, { sandbox, problemsDir, boxId: 2 });
    expect(result.verdict).toBe("AC");
    expect(result.score).toBe(100);
    expect(result.maxScore).toBe(100);
    expect(result.testResults).toHaveLength(6);
    expect(result.testResults.every((t) => t.verdict === "AC")).toBe(true);
    expect(result.subtaskResults).toEqual([
      { subtaskId: 10, passed: true, points: 30 },
      { subtaskId: 20, passed: true, points: 70 },
    ]);
    // every sandbox call received the runner's box id
    expect(sandbox.calls.every((c) => c.boxId === 2)).toBe(true);
    expect(sandbox.calls[0]!.limits.timeLimitMs).toBe(5000);
    // 1 syntax check + 6 test runs
    expect(sandbox.calls).toHaveLength(7);
  });

  it("gives CE and runs no tests when the syntax check fails", async () => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, source: "SYNTAX_ERROR" }, { sandbox, problemsDir });
    expect(result.verdict).toBe("CE");
    expect(result.score).toBe(0);
    expect(result.maxScore).toBe(100);
    expect(result.compileOutput).toContain("SyntaxError");
    expect(result.testResults).toHaveLength(0);
    expect(result.subtaskResults).toHaveLength(2);
    expect(result.subtaskResults.every((s) => !s.passed)).toBe(true);
    expect(sandbox.calls).toHaveLength(1);
  });

  it("awards partial score when only one subtask passes, skipping failed subtask's remaining tests", async () => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, source: "add-small" }, { sandbox, problemsDir });
    expect(result.score).toBe(30);
    expect(result.verdict).toBe("WA");
    // 3 tests of subtask 1 pass, then subtask 2 fails on its first test (04)
    expect(result.testResults.map((t) => [t.testId, t.verdict])).toEqual([
      [1, "AC"],
      [2, "AC"],
      [3, "AC"],
      [4, "WA"],
    ]);
    expect(result.subtaskResults).toEqual([
      { subtaskId: 10, passed: true, points: 30 },
      { subtaskId: 20, passed: false, points: 0 },
    ]);
  });

  it("continues to later subtasks after a failure in an earlier one", async () => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, source: "tle-on-1-2" }, { sandbox, problemsDir });
    expect(result.subtaskResults).toEqual([
      { subtaskId: 10, passed: false, points: 0 },
      { subtaskId: 20, passed: true, points: 70 },
    ]);
    expect(result.score).toBe(70);
    expect(result.verdict).toBe("TLE");
    expect(result.testResults[0]).toMatchObject({ testId: 1, verdict: "TLE" });
    expect(result.timeMs).toBe(2000);
  });

  it.each([
    ["mle", "MLE"],
    ["re", "RE"],
    ["ole", "OLE"],
  ] as const)("maps sandbox outcome for %s to %s", async (source, verdict) => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, source }, { sandbox, problemsDir });
    expect(result.verdict).toBe(verdict);
    expect(result.score).toBe(0);
    expect(result.testResults).toHaveLength(2); // first test of each subtask
  });

  it("explains runtime errors with the last stderr line", async () => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, source: "re" }, { sandbox, problemsDir });
    expect(result.testResults[0]!.message).toBe("ZeroDivisionError: division by zero");
  });

  it("returns IE for unsupported languages", async () => {
    const sandbox = new FakeSandbox();
    const result = await judgeSubmission({ ...job, language: "cobol" }, { sandbox, problemsDir });
    expect(result.verdict).toBe("IE");
    expect(result.compileOutput).toContain("unsupported language");
    expect(sandbox.calls).toHaveLength(0);
  });
});

const runJob: JudgeRunJob = {
  runId: 5,
  language: "python3",
  source: "add",
  input: "2 5\n",
  timeLimitMs: 2000,
  memoryLimitMb: 256,
};

describe("runCode", () => {
  it("executes with custom stdin and returns stdout as OK", async () => {
    const sandbox = new FakeSandbox();
    const result = await runCode(runJob, { sandbox, boxId: 3 });
    expect(result.verdict).toBe("OK");
    expect(result.stdout).toBe("7\n");
    expect(result.compileOutput).toBeNull();
    expect(sandbox.calls).toHaveLength(2);
    expect(sandbox.calls[1]!.stdin).toBe("2 5\n");
    expect(sandbox.calls[1]!.boxId).toBe(3);
    expect(sandbox.calls[1]!.limits.timeLimitMs).toBe(2000);
    expect(sandbox.calls[1]!.limits.memoryKb).toBe(256 * 1024);
  });

  it("returns CE without running code when syntax check fails", async () => {
    const sandbox = new FakeSandbox();
    const result = await runCode({ ...runJob, source: "SYNTAX_ERROR" }, { sandbox });
    expect(result.verdict).toBe("CE");
    expect(result.stdout).toBe("");
    expect(result.compileOutput).toContain("SyntaxError");
    expect(sandbox.calls).toHaveLength(1);
  });

  it.each([
    ["tle-on-1-2", "1 2", "TLE"],
    ["mle", "", "MLE"],
    ["ole", "", "OLE"],
    ["re", "", "RE"],
  ] as const)("maps %s to %s", async (source, input, verdict) => {
    const sandbox = new FakeSandbox();
    const result = await runCode({ ...runJob, source, input }, { sandbox });
    expect(result.verdict).toBe(verdict);
  });

  it("keeps stderr for runtime errors", async () => {
    const sandbox = new FakeSandbox();
    const result = await runCode({ ...runJob, source: "re" }, { sandbox });
    expect(result.verdict).toBe("RE");
    expect(result.stderr).toContain("ZeroDivisionError");
  });

  it("returns IE for unsupported languages", async () => {
    const sandbox = new FakeSandbox();
    const result = await runCode({ ...runJob, language: "cobol" }, { sandbox });
    expect(result.verdict).toBe("IE");
    expect(result.compileOutput).toContain("unsupported language");
    expect(sandbox.calls).toHaveLength(0);
  });
});
