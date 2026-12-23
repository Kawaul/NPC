import { parseArgs } from "node:util";
import { hashPassword } from "@npc/shared/crypto";
import { createPool } from "./_env";

const { values } = parseArgs({
  options: {
    username: { type: "string" },
    password: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "contestant" },
  },
});

const username = values.username?.trim() ?? "";
const password = values.password ?? "";
const role = values.role ?? "contestant";
const displayName = values.name?.trim() || username;

if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
  console.error("--username must be 3-32 chars: letters, digits, '_', '.', '-'");
  process.exit(1);
}
if (password.length < 8) {
  console.error("--password must be at least 8 characters");
  process.exit(1);
}
if (role !== "admin" && role !== "contestant") {
  console.error("--role must be admin or contestant");
  process.exit(1);
}

const pool = createPool();
try {
  const res = await pool.query<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [username, displayName, hashPassword(password), role],
  );
  console.log(`Created user #${res.rows[0]!.id} ${username} (${role})`);
} catch (err) {
  const code = (err as { code?: string }).code;
  if (code === "23505") console.error(`User "${username}" already exists.`);
  else console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
