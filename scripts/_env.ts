import { existsSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";

// Load .env from the repo root if present (existing env vars win).
const envPath = path.resolve(process.cwd(), ".env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

export function databaseUrl(): string {
  return process.env.DATABASE_URL ?? "postgres://npc:npc@127.0.0.1:5432/npc";
}

export function createPool(): Pool {
  return new Pool({ connectionString: databaseUrl() });
}
