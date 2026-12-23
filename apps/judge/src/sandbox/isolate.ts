import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runProcess } from "../process";
import { parseIsolateMeta } from "./meta";
import { makeResult, type ExecuteResult, type ExecuteSpec, type Sandbox } from "./types";

export interface IsolateOptions {
  /** Path or name of the isolate binary (default: "isolate"). */
  bin: string;
}

async function readTextSafe(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return "";
  }
}

async function fileSizeSafe(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/**
 * Real sandbox: runs untrusted code through `isolate` (ioi/isolate 2.x,
 * cgroups v2). Must run on a Linux host where isolate is installed and
 * `isolate.service` is active. Never use this on Windows/WSL2.
 */
export class IsolateSandbox implements Sandbox {
  readonly name = "isolate";

  constructor(private readonly options: IsolateOptions) {}

  async execute(spec: ExecuteSpec): Promise<ExecuteResult> {
    const bin = this.options.bin;
    const boxId = spec.boxId;
    const metaDir = await mkdtemp(path.join(os.tmpdir(), "npc-iso-"));
    const metaPath = path.join(metaDir, "meta.txt");

    try {
      const init = await runProcess(bin, ["--cg", `--box-id=${boxId}`, "--init"], {
        timeoutMs: 15_000,
      });
      if (init.timedOut || init.code !== 0) {
        return makeResult("internal_error", {
          message: `isolate --init failed (code ${init.code}): ${init.stderr.trim().slice(0, 500)}`,
        });
      }
      const boxDir = init.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();
      if (!boxDir) {
        return makeResult("internal_error", { message: "isolate --init printed no box path" });
      }

      try {
        await writeFile(path.join(boxDir, spec.sourceFilename), spec.source, { mode: 0o600 });
        await writeFile(path.join(boxDir, "input.txt"), spec.stdin, { mode: 0o600 });

        const env: Record<string, string> = { LC_ALL: "C.UTF-8", ...spec.env };
        const envArgs = Object.entries(env).map(([k, v]) => `--env=${k}=${v}`);

        const timeSec = (spec.limits.timeLimitMs / 1000).toFixed(3);
        const wallSec = (spec.limits.wallTimeMs / 1000).toFixed(3);
        const args = [
          "--cg",
          `--box-id=${boxId}`,
          "--run",
          `--meta=${metaPath}`,
          "--stdin=input.txt",
          "--stdout=output.txt",
          "--stderr=stderr.txt",
          `--time=${timeSec}`,
          "--extra-time=0.2",
          `--wall-time=${wallSec}`,
          `--cg-mem=${spec.limits.memoryKb}`,
          `--processes=${spec.limits.processLimit}`,
          "--open-files=64",
          `--fsize=${spec.limits.outputLimitKb + 64}`,
          ...envArgs,
          "--",
          ...spec.argv,
        ];

        const run = await runProcess(bin, args, {
          cwd: boxDir,
          timeoutMs: spec.limits.wallTimeMs + 15_000,
        });

        const meta = parseIsolateMeta(await readTextSafe(metaPath));
        const outPath = path.join(boxDir, "output.txt");
        const outSize = await fileSizeSafe(outPath);
        const limitBytes = spec.limits.outputLimitKb * 1024;
        const stdout = outSize > limitBytes ? "" : await readTextSafe(outPath);
        const stderr = (await readTextSafe(path.join(boxDir, "stderr.txt"))).slice(0, 4000);

        const base: Partial<ExecuteResult> = {
          exitCode: meta.exitcode ?? null,
          signal: meta.exitsig ?? null,
          timeMs: (meta.timeSec ?? 0) * 1000,
          wallTimeMs: (meta.wallTimeSec ?? 0) * 1000,
          memoryKb: Math.round(meta.cgMemKb ?? meta.maxRssKb ?? 0),
          stdout,
          stderr,
          message: meta.message ?? null,
        };

        // 1) output limit (file too large, or killed by SIGXFSZ)
        if (outSize > limitBytes || meta.exitsig === 25) {
          return makeResult("output_limit", { ...base, stdout: "", message: "output limit exceeded" });
        }
        // 2) timeout
        if (run.timedOut || meta.status === "TO") {
          return makeResult("time_limit", { ...base, message: meta.message ?? "time limit exceeded" });
        }
        // 3) OOM by cgroup
        if (meta.cgOomKilled) {
          return makeResult("memory_limit", { ...base, message: "memory limit exceeded" });
        }
        // 4) program failures
        if (meta.status === "SG") {
          const sig = meta.exitsig;
          const nearLimit =
            meta.cgMemKb !== undefined && meta.cgMemKb >= spec.limits.memoryKb * 0.95;
          if ((sig === 9 || sig === 11) && nearLimit) {
            return makeResult("memory_limit", { ...base, message: "memory limit exceeded" });
          }
          return makeResult("signal", base);
        }
        if (meta.status === "RE") {
          return makeResult("runtime_error", base);
        }
        if (meta.status === undefined && run.code === 0) {
          return makeResult("ok", base);
        }
        // 5) anything else is an isolate/internal problem
        return makeResult("internal_error", {
          ...base,
          message:
            meta.message ??
            `unexpected isolate state (status=${meta.status ?? "none"}, exit=${run.code ?? "null"}, signal=${run.signal ?? "none"})`,
        });
      } finally {
        await runProcess(bin, ["--cg", `--box-id=${boxId}`, "--cleanup"], { timeoutMs: 15_000 });
      }
    } finally {
      await rm(metaDir, { recursive: true, force: true });
    }
  }
}
