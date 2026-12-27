import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  overallVerdict,
  scoreSubtasks,
  RUN_OUTPUT_LIMIT_KB,
  type CheckerKind,
  type JudgeJob,
  type JudgeResult,
  type JudgeRunJob,
  type JudgeRunResult,
  type JudgeSubtaskResult,
  type JudgeTestResult,
  type RunVerdict,
  type Verdict,
} from "@npc/shared";
import { checkOutput } from "./checkers/compare";
import { getLanguage } from "./languages";
import type { ExecuteResult, Sandbox } from "./sandbox/types";

export interface RunnerOptions {
  sandbox: Sandbox;
  /** Directory containing <slug>/tests/<key>.in|.out */
  problemsDir: string;
  /** isolate box id; must be unique among concurrently running judge calls. */
  boxId?: number;
  /** Max captured stdout per test (KB). */
  outputLimitKb?: number;
  /** Syntax-check time limit (ms). */
  compileTimeMs?: number;
  /** Added to the CPU time limit to get the wall-clock hard limit (ms). */
  wallSlackMs?: number;
  /** Max processes/threads inside the sandbox. */
  processLimit?: number;
}

const DEFAULTS = {
  boxId: 0,
  outputLimitKb: 16 * 1024,
  compileTimeMs: 5000,
  wallSlackMs: 2000,
  processLimit: 32,
};

function failedSubtasks(job: JudgeJob): JudgeSubtaskResult[] {
  return job.subtasks.map((s) => ({ subtaskId: s.id, passed: false, points: 0 }));
}

function maxScoreOf(job: JudgeJob): number {
  return job.subtasks.reduce((sum, s) => sum + s.points, 0);
}

function failureResult(job: JudgeJob, verdict: Verdict, message: string): JudgeResult {
  return {
    verdict,
    score: 0,
    maxScore: maxScoreOf(job),
    timeMs: 0,
    memoryKb: 0,
    compileOutput: message.slice(0, 4000),
    testResults: [],
    subtaskResults: failedSubtasks(job),
  };
}

function summarizeError(run: ExecuteResult): string {
  if (run.outcome === "signal") {
    return run.signal !== null ? `killed by signal ${run.signal}` : "killed by signal";
  }
  const lines = run.stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const last = lines.at(-1);
  if (last) return last.slice(0, 300);
  if (run.exitCode !== null) return `exited with code ${run.exitCode}`;
  return "runtime error";
}

function verdictForRun(
  run: ExecuteResult,
  expected: string,
  checker: CheckerKind,
  floatEpsilon: number | null,
): { verdict: Verdict; message: string | null } {
  switch (run.outcome) {
    case "ok":
      return checkOutput(run.stdout, expected, { kind: checker, floatEpsilon })
        ? { verdict: "AC", message: null }
        : { verdict: "WA", message: null };
    case "time_limit":
      return { verdict: "TLE", message: "time limit exceeded" };
    case "memory_limit":
      return { verdict: "MLE", message: "memory limit exceeded" };
    case "output_limit":
      return { verdict: "OLE", message: "output limit exceeded" };
    case "runtime_error":
    case "signal":
      return { verdict: "RE", message: summarizeError(run) };
    case "internal_error":
      return { verdict: "IE", message: (run.message ?? "sandbox error").slice(0, 300) };
  }
}

/**
 * Judge one submission:
 * 1. Syntax-check the source inside the sandbox (failure -> CE).
 * 2. For every subtask (in order), run its tests until the first failure.
 *    A failed test stops the current subtask only; later subtasks still run
 *    because IOI scoring awards points per subtask.
 * 3. Score = sum of points of fully passed subtasks.
 */
export async function judgeSubmission(job: JudgeJob, opts: RunnerOptions): Promise<JudgeResult> {
  const boxId = opts.boxId ?? DEFAULTS.boxId;
  const outputLimitKb = opts.outputLimitKb ?? DEFAULTS.outputLimitKb;
  const compileTimeMs = opts.compileTimeMs ?? DEFAULTS.compileTimeMs;
  const wallSlackMs = opts.wallSlackMs ?? DEFAULTS.wallSlackMs;
  const processLimit = opts.processLimit ?? DEFAULTS.processLimit;

  const adapter = getLanguage(job.language);
  if (!adapter) {
    return failureResult(job, "IE", `unsupported language: ${job.language}`);
  }

  const sourcePath = `/box/${adapter.sourceFilename}`;

  // ---- 1) Syntax check ----------------------------------------
  try {
    const check = await opts.sandbox.execute({
      boxId,
      sourceFilename: adapter.sourceFilename,
      source: job.source,
      argv: adapter.syntaxCheck(sourcePath),
      stdin: "",
      limits: {
        timeLimitMs: compileTimeMs,
        wallTimeMs: compileTimeMs + wallSlackMs,
        memoryKb: 512 * 1024,
        outputLimitKb: 64,
        processLimit: 8,
      },
      env: adapter.env,
    });
    if (check.outcome !== "ok") {
      const detail = (check.stderr || check.message || `syntax check failed (${check.outcome})`).trim();
      return failureResult(job, "CE", detail || "syntax error");
    }
  } catch (err) {
    return failureResult(job, "IE", `syntax check failed: ${(err as Error).message}`);
  }

  // ---- 2) Run tests per subtask --------------------------------
  const testsDir = path.join(opts.problemsDir, job.problem.slug, "tests");
  const subtasks = [...job.subtasks].sort((a, b) => a.position - b.position || a.id - b.id);
  const testResults: JudgeTestResult[] = [];
  const subtaskResults: JudgeSubtaskResult[] = [];
  let maxTimeMs = 0;
  let maxMemoryKb = 0;

  try {
    for (const st of subtasks) {
      const tests = [...st.tests].sort((a, b) => a.position - b.position || a.id - b.id);
      let passed = true;
      for (const t of tests) {
        const input = await readFile(path.join(testsDir, `${t.key}.in`), "utf8");
        const expected = await readFile(path.join(testsDir, `${t.key}.out`), "utf8");

        const run = await opts.sandbox.execute({
          boxId,
          sourceFilename: adapter.sourceFilename,
          source: job.source,
          argv: adapter.run(sourcePath),
          stdin: input,
          limits: {
            timeLimitMs: job.problem.timeLimitMs,
            wallTimeMs: job.problem.timeLimitMs + wallSlackMs,
            memoryKb: job.problem.memoryLimitMb * 1024,
            outputLimitKb,
            processLimit,
          },
          env: adapter.env,
        });
        maxTimeMs = Math.max(maxTimeMs, run.timeMs);
        maxMemoryKb = Math.max(maxMemoryKb, run.memoryKb);

        const { verdict, message } = verdictForRun(
          run,
          expected,
          job.problem.checker,
          job.problem.floatEpsilon,
        );
        testResults.push({
          testId: t.id,
          verdict,
          timeMs: run.timeMs,
          memoryKb: run.memoryKb,
          message: message ?? null,
        });
        if (verdict !== "AC") {
          passed = false;
          break; // stop this subtask only; remaining subtasks still run
        }
      }
      subtaskResults.push({
        subtaskId: st.id,
        passed,
        points: passed ? st.points : 0,
      });
    }
  } catch (err) {
    return {
      verdict: "IE",
      score: 0,
      maxScore: maxScoreOf(job),
      timeMs: maxTimeMs,
      memoryKb: maxMemoryKb,
      compileOutput: `judge error: ${(err as Error).message}`.slice(0, 4000),
      testResults,
      subtaskResults,
    };
  }

  // ---- 3) Score & verdict --------------------------------------
  const pointsById = new Map(job.subtasks.map((s) => [s.id, s.points]));
  const { score, maxScore } = scoreSubtasks(
    subtaskResults.map((r) => ({
      id: r.subtaskId,
      points: pointsById.get(r.subtaskId) ?? 0,
      passed: r.passed,
    })),
  );
  const verdict = overallVerdict({
    testVerdicts: testResults.map((r) => r.verdict),
    allSubtasksPassed: subtaskResults.length > 0 && subtaskResults.every((r) => r.passed),
  });

  return {
    verdict,
    score,
    maxScore,
    timeMs: maxTimeMs,
    memoryKb: maxMemoryKb,
    compileOutput: null,
    testResults,
    subtaskResults,
  };
}

export interface RunRunnerOptions {
  sandbox: Sandbox;
  /** isolate box id; must be unique among concurrently running judge calls. */
  boxId?: number;
  /** Max captured stdout per trial run (KB). */
  outputLimitKb?: number;
  /** Syntax-check time limit (ms). */
  compileTimeMs?: number;
  /** Added to the CPU time limit to get the wall-clock hard limit (ms). */
  wallSlackMs?: number;
  /** Max processes/threads inside the sandbox. */
  processLimit?: number;
}

function runFailure(verdict: RunVerdict, compileOutput: string | null = null): JudgeRunResult {
  return {
    verdict,
    stdout: "",
    stderr: "",
    timeMs: 0,
    memoryKb: 0,
    compileOutput,
  };
}

function runVerdictForOutcome(outcome: ExecuteResult["outcome"]): RunVerdict {
  switch (outcome) {
    case "ok":
      return "OK";
    case "time_limit":
      return "TLE";
    case "memory_limit":
      return "MLE";
    case "output_limit":
      return "OLE";
    case "runtime_error":
    case "signal":
      return "RE";
    case "internal_error":
      return "IE";
  }
}

/**
 * Execute one trial code run ("ทดสอบโค้ด") with custom stdin.
 * Same sandbox and syntax check as judging, but no expected output and no score.
 */
export async function runCode(run: JudgeRunJob, opts: RunRunnerOptions): Promise<JudgeRunResult> {
  const boxId = opts.boxId ?? DEFAULTS.boxId;
  const outputLimitKb = opts.outputLimitKb ?? RUN_OUTPUT_LIMIT_KB;
  const compileTimeMs = opts.compileTimeMs ?? DEFAULTS.compileTimeMs;
  const wallSlackMs = opts.wallSlackMs ?? DEFAULTS.wallSlackMs;
  const processLimit = opts.processLimit ?? DEFAULTS.processLimit;

  const adapter = getLanguage(run.language);
  if (!adapter) {
    return runFailure("IE", `unsupported language: ${run.language}`);
  }

  const sourcePath = `/box/${adapter.sourceFilename}`;

  try {
    const check = await opts.sandbox.execute({
      boxId,
      sourceFilename: adapter.sourceFilename,
      source: run.source,
      argv: adapter.syntaxCheck(sourcePath),
      stdin: "",
      limits: {
        timeLimitMs: compileTimeMs,
        wallTimeMs: compileTimeMs + wallSlackMs,
        memoryKb: 512 * 1024,
        outputLimitKb: 64,
        processLimit: 8,
      },
      env: adapter.env,
    });
    if (check.outcome !== "ok") {
      const detail = (check.stderr || check.message || `syntax check failed (${check.outcome})`).trim();
      return runFailure("CE", (detail || "syntax error").slice(0, 4000));
    }
  } catch (err) {
    return runFailure("IE", `syntax check failed: ${(err as Error).message}`.slice(0, 4000));
  }

  try {
    const executed = await opts.sandbox.execute({
      boxId,
      sourceFilename: adapter.sourceFilename,
      source: run.source,
      argv: adapter.run(sourcePath),
      stdin: run.input,
      limits: {
        timeLimitMs: run.timeLimitMs,
        wallTimeMs: run.timeLimitMs + wallSlackMs,
        memoryKb: run.memoryLimitMb * 1024,
        outputLimitKb,
        processLimit,
      },
      env: adapter.env,
    });
    const verdict = runVerdictForOutcome(executed.outcome);
    const fallbackMessage =
      verdict === "OK" ? "" : (executed.message ?? (verdict === "RE" ? "runtime error" : ""));
    const stderr = (executed.stderr || fallbackMessage).slice(0, 8000);
    return {
      verdict,
      stdout: executed.stdout.slice(0, 100_000),
      stderr,
      timeMs: executed.timeMs,
      memoryKb: executed.memoryKb,
      compileOutput: null,
    };
  } catch (err) {
    return runFailure("IE", `run failed: ${(err as Error).message}`.slice(0, 4000));
  }
}
