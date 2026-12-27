import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { JudgeClient } from "./client";
import { loadConfig, type JudgeConfig } from "./config";
import { RUN_OUTPUT_LIMIT_KB } from "@npc/shared";
import { runCode, judgeSubmission } from "./runner";
import { createSandbox, type Sandbox } from "./sandbox";

export async function runWorkerLoop(
  cfg: JudgeConfig,
  client: Pick<
    JudgeClient,
    "claim" | "heartbeat" | "heartbeatRun" | "report" | "reportRun"
  >,
  sandbox: Sandbox,
  boxId: number,
  shouldStop: () => boolean,
): Promise<void> {
  while (!shouldStop()) {
    let claimed;
    try {
      claimed = await client.claim(cfg.workerId, cfg.leaseSeconds);
    } catch (err) {
      console.error(`[judge ${boxId}] claim failed: ${(err as Error).message}`);
      await sleep(cfg.pollIntervalMs * 2);
      continue;
    }

    if (claimed.run) {
      const currentRun = claimed.run;
      console.log(`[judge ${boxId}] trial run #${currentRun.runId} (${currentRun.language})`);
      const runHeartbeat = setInterval(
        () => {
          client.heartbeatRun(cfg.workerId, currentRun.runId, cfg.leaseSeconds).catch(() => {
            /* transient errors are fine; the lease is renewed again later */
          });
        },
        Math.max(1000, Math.floor((cfg.leaseSeconds * 1000) / 3)),
      );
      try {
        const result = await runCode(currentRun, {
          sandbox,
          boxId,
          outputLimitKb: RUN_OUTPUT_LIMIT_KB,
          compileTimeMs: cfg.compileTimeMs,
          wallSlackMs: cfg.wallSlackMs,
        });
        await client.reportRun(cfg.workerId, currentRun.runId, result);
        console.log(
          `[judge ${boxId}] trial run #${currentRun.runId}: ${result.verdict} (${Math.round(result.timeMs)} ms)`,
        );
      } catch (err) {
        console.error(
          `[judge ${boxId}] trial run #${currentRun.runId} failed: ${(err as Error).message}`,
        );
        await sleep(1000);
      } finally {
        clearInterval(runHeartbeat);
      }
      continue;
    }

    const job = claimed.job;
    if (!job) {
      await sleep(cfg.pollIntervalMs);
      continue;
    }

    const current = job;
    console.log(`[judge ${boxId}] judging submission #${current.submissionId} (${current.language})`);
    const heartbeat = setInterval(
      () => {
        client.heartbeat(cfg.workerId, current.submissionId, cfg.leaseSeconds).catch(() => {
          /* transient errors are fine; the lease is renewed again later */
        });
      },
      Math.max(1000, Math.floor((cfg.leaseSeconds * 1000) / 3)),
    );

    try {
      const result = await judgeSubmission(current, {
        sandbox,
        problemsDir: cfg.problemsDir,
        boxId,
        outputLimitKb: cfg.outputLimitKb,
        compileTimeMs: cfg.compileTimeMs,
        wallSlackMs: cfg.wallSlackMs,
      });
      await client.report(cfg.workerId, current.submissionId, result);
      console.log(
        `[judge ${boxId}] submission #${current.submissionId}: ${result.verdict} ${result.score}/${result.maxScore} (${Math.round(result.timeMs)} ms)`,
      );
    } catch (err) {
      console.error(
        `[judge ${boxId}] submission #${current.submissionId} failed: ${(err as Error).message}`,
      );
      await sleep(1000);
    } finally {
      clearInterval(heartbeat);
    }
  }
}

async function main(): Promise<void> {
  // Local dev convenience: load the repo-root .env when no token was injected
  // by the environment (systemd passes NPC_JUDGE_TOKEN via EnvironmentFile).
  if (process.env.NPC_JUDGE_TOKEN === undefined) {
    const envPath = path.resolve(process.cwd(), ".env");
    if (existsSync(envPath)) process.loadEnvFile(envPath);
  }
  const cfg = loadConfig();
  const client = new JudgeClient(cfg.apiBaseUrl, cfg.token);
  const sandbox = createSandbox({
    mode: cfg.sandboxMode,
    isolateBin: cfg.isolateBin,
    pythonBin: cfg.pythonBin,
  });

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(`[judge] ${signal} received, finishing current jobs...`);
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));

  console.log(
    `[judge] worker=${cfg.workerId} api=${cfg.apiBaseUrl} sandbox=${sandbox.name} concurrency=${cfg.concurrency} problems=${cfg.problemsDir}`,
  );
  if (cfg.sandboxMode === "direct") {
    console.warn("[judge] WARNING: NPC_SANDBOX=direct runs untrusted code WITHOUT isolation. Dev/demo only!");
  }

  const loops = Array.from({ length: cfg.concurrency }, (_, slot) =>
    runWorkerLoop(cfg, client, sandbox, slot, () => stopping),
  );
  await Promise.all(loops);
  console.log("[judge] stopped.");
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[judge] fatal: ${(err as Error).message}`);
    process.exit(1);
  });
}
