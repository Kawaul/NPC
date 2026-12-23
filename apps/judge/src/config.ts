import os from "node:os";
import path from "node:path";

export interface JudgeConfig {
  apiBaseUrl: string;
  token: string;
  workerId: string;
  concurrency: number;
  problemsDir: string;
  sandboxMode: "isolate" | "direct";
  isolateBin: string;
  pythonBin?: string;
  outputLimitKb: number;
  compileTimeMs: number;
  wallSlackMs: number;
  leaseSeconds: number;
  pollIntervalMs: number;
}

function intFromEnv(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max} (got "${raw}")`);
  }
  return value;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): JudgeConfig {
  const token = env.NPC_JUDGE_TOKEN?.trim();
  if (!token) throw new Error("NPC_JUDGE_TOKEN is required (must match JUDGE_TOKEN on the server)");

  const mode = (env.NPC_SANDBOX ?? "isolate").trim().toLowerCase();
  if (mode !== "isolate" && mode !== "direct") {
    throw new Error(`NPC_SANDBOX must be "isolate" or "direct" (got "${mode}")`);
  }

  return {
    apiBaseUrl: (env.NPC_API_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, ""),
    token,
    workerId: env.NPC_WORKER_ID?.trim() || `${os.hostname()}-${process.pid}`,
    concurrency: intFromEnv(
      env,
      "NPC_JUDGE_CONCURRENCY",
      Math.max(1, os.cpus().length - 1),
      1,
      32,
    ),
    problemsDir: path.resolve(env.NPC_PROBLEMS_DIR ?? "data/problems"),
    sandboxMode: mode,
    isolateBin: env.NPC_ISOLATE_BIN?.trim() || "isolate",
    pythonBin: env.NPC_PYTHON_BIN?.trim() || undefined,
    outputLimitKb: intFromEnv(env, "NPC_OUTPUT_LIMIT_KB", 16 * 1024, 64, 1024 * 1024),
    compileTimeMs: intFromEnv(env, "NPC_COMPILE_TIME_MS", 5000, 500, 120_000),
    wallSlackMs: intFromEnv(env, "NPC_WALL_SLACK_MS", 2000, 200, 60_000),
    leaseSeconds: intFromEnv(env, "NPC_LEASE_SECONDS", 90, 30, 600),
    pollIntervalMs: intFromEnv(env, "NPC_POLL_INTERVAL_MS", 1000, 100, 30_000),
  };
}
