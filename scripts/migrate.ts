import { migrate } from "@npc/db";
import { createPool } from "./_env";

const pool = createPool();
try {
  const ran = await migrate(pool);
  console.log(
    ran.length > 0 ? `Applied migrations: ${ran.join(", ")}` : "Database is already up to date.",
  );
} finally {
  await pool.end();
}
