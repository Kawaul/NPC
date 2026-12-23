import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeResult, type ExecuteResult, type ExecuteSpec, type Sandbox } from "./types";

export interface DirectOptions {
  /** Python interpreter on the host (default: python on Windows, python3 elsewhere). */
  pythonBin?: string;
}

interface SpawnOutcome {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  overflow: boolean;
}

/**
 * UNSAFE local development mode.
 *
 * Runs submitted code directly as a child process with a wall-clock timeout
 * and an output cap. There is NO filesystem, network, memory or process
 * isolation. Only enable it explicitly with NPC_SANDBOX=direct on a dev
 * machine / demo, never for an internet-facing contest.
 */
export class DirectSandbox implements Sandbox {
  readonly name = "direct-unsafe";

  constructor(private readonly options: DirectOptions = {}) {}

  async execute(spec: ExecuteSpec): Promise<ExecuteResult> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "npc-direct-"));
    const started = performance.now();
    try {
      const srcPath = path.join(dir, spec.sourceFilename);
      await writeFile(srcPath, spec.source);
      const argv = spec.argv.map((a) => {
        if (a === `/box/${spec.sourceFilename}`) return srcPath;
        return this.resolveBinary(a);
      });
      const [command, ...args] = argv;
      if (!command) return makeResult("internal_error", { message: "empty argv" });

      const maxBytes = spec.limits.outputLimitKb * 1024;
      const outcome = await spawnWithInput(command, args, spec.stdin, {
        cwd: dir,
        env: { ...process.env, ...spec.env },
        timeoutMs: spec.limits.wallTimeMs,
        maxOutputBytes: maxBytes,
      });
      const wallMs = performance.now() - started;
      const clean = (s: string) => s.replaceAll(srcPath, "/box/main.py").replaceAll(dir, "/box");
      const base: Partial<ExecuteResult> = {
        exitCode: outcome.code,
        signal: outcome.signal === null ? null : signalNumber(outcome.signal),
        timeMs: wallMs,
        wallTimeMs: wallMs,
        memoryKb: 0,
        stdout: outcome.overflow ? "" : outcome.stdout,
        stderr: clean(outcome.stderr).slice(0, 4000),
      };

      if (outcome.overflow) {
        return makeResult("output_limit", { ...base, message: "output limit exceeded" });
      }
      if (outcome.timedOut) {
        return makeResult("time_limit", { ...base, message: "time limit exceeded" });
      }
      if (outcome.signal !== null) {
        return makeResult("signal", base);
      }
      if (outcome.code === 0) {
        return makeResult("ok", base);
      }
      return makeResult("runtime_error", base);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private resolveBinary(file: string): string {
    if (file === "/usr/bin/python3" || file === "python3") {
      return this.options.pythonBin ?? (process.platform === "win32" ? "python" : "python3");
    }
    return file;
  }
}

const SIGNALS: Record<string, number> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGILL: 4,
  SIGTRAP: 5,
  SIGABRT: 6,
  SIGBUS: 7,
  SIGFPE: 8,
  SIGKILL: 9,
  SIGSEGV: 11,
  SIGPIPE: 13,
  SIGALRM: 14,
  SIGTERM: 15,
};

function signalNumber(signal: NodeJS.Signals): number {
  return SIGNALS[signal] ?? 0;
}

function spawnWithInput(
  command: string,
  args: readonly string[],
  stdin: string,
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; maxOutputBytes: number },
): Promise<SpawnOutcome> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let overflow = false;
    let settled = false;

    const child = spawn(command, [...args], {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut, overflow });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, Math.max(1, opts.timeoutMs));

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > opts.maxOutputBytes) {
        overflow = true;
        child.kill("SIGKILL");
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > 64 * 1024) return;
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      stderr += err.message;
      finish(null, null);
    });
    child.on("close", (code, signal) => finish(code, signal));

    child.stdin.on("error", () => {
      /* the program may exit before reading all input (EPIPE) */
    });
    child.stdin.end(stdin);
  });
}
