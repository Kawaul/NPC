import { Pool } from "pg";

const globalForDb = globalThis as unknown as { npcPool?: Pool };

/** Lazily create a single shared pg Pool per server process. */
export function getPool(): Pool {
  if (!globalForDb.npcPool) {
    globalForDb.npcPool = new Pool({
      connectionString: process.env.DATABASE_URL ?? "postgres://npc:npc@127.0.0.1:5432/npc",
      max: 10,
    });
  }
  return globalForDb.npcPool;
}
