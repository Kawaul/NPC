import { spawn } from "node:child_process";

export interface ProcessResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxCaptureBytes?: number;
}

/** Run a helper process (isolate) and capture bounded stdout/stderr. */
export function runProcess(
  command: string,
  args: readonly string[],
  opts: ProcessOptions,
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const max = opts.maxCaptureBytes ?? 256 * 1024;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const child = spawn(command, [...args], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const append = (current: string, chunk: Buffer): string => {
      if (current.length >= max) return current;
      return current + chunk.toString("utf8").slice(0, max - current.length);
    };

    child.stdout.on("data", (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, Math.max(1, opts.timeoutMs));

    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    };

    child.on("error", (err) => {
      stderr = `${stderr}\n${err.message}`.trim();
      finish(null, null);
    });
    child.on("close", (code, signal) => finish(code, signal));
  });
}
