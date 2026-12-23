export interface ExecuteLimits {
  /** CPU time limit in milliseconds. */
  timeLimitMs: number;
  /** Wall-clock hard limit in milliseconds. */
  wallTimeMs: number;
  /** Memory limit in kilobytes. */
  memoryKb: number;
  /** Maximum captured stdout in kilobytes. */
  outputLimitKb: number;
  /** Maximum number of processes/threads inside the sandbox. */
  processLimit: number;
}

export interface ExecuteSpec {
  /** isolate box id; must be unique among concurrently running executions. */
  boxId: number;
  sourceFilename: string;
  source: string;
  /** argv of the program to run inside the sandbox. */
  argv: string[];
  stdin: string;
  limits: ExecuteLimits;
  env?: Record<string, string>;
}

export type ExecuteOutcome =
  | "ok"
  | "runtime_error"
  | "signal"
  | "time_limit"
  | "memory_limit"
  | "output_limit"
  | "internal_error";

export interface ExecuteResult {
  outcome: ExecuteOutcome;
  exitCode: number | null;
  signal: number | null;
  timeMs: number;
  wallTimeMs: number;
  memoryKb: number;
  stdout: string;
  stderr: string;
  message: string | null;
}

export interface Sandbox {
  readonly name: string;
  execute(spec: ExecuteSpec): Promise<ExecuteResult>;
}

export function makeResult(
  outcome: ExecuteOutcome,
  partial: Partial<ExecuteResult> = {},
): ExecuteResult {
  return {
    outcome,
    exitCode: null,
    signal: null,
    timeMs: 0,
    wallTimeMs: 0,
    memoryKb: 0,
    stdout: "",
    stderr: "",
    message: null,
    ...partial,
  };
}
