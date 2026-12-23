import path from "node:path";
import { defaultProblemsDir } from "@npc/db";
import { hashPassword } from "@npc/shared/crypto";
import { importProblem } from "./_import";
import { createPool } from "./_env";

/**
 * Demo seed: admin + contestant accounts, the sample problem and a contest
 * that is open for 30 days. Passwords can be overridden via env; change them
 * (or delete the demo users) before any real event.
 */
const adminPassword = process.env.DEMO_ADMIN_PASSWORD ?? "admin12345";
const userPassword = process.env.DEMO_USER_PASSWORD ?? "demo12345";

const pool = createPool();
try {
  const users: Array<[string, string, string, string]> = [
    ["admin", "Admin", adminPassword, "admin"],
    ["demo", "Demo Contestant", userPassword, "contestant"],
  ];
  for (const [username, displayName, password, role] of users) {
    await pool.query(
      `INSERT INTO users (username, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO NOTHING`,
      [username, displayName, hashPassword(password), role],
    );
  }

  const problem = await importProblem(
    pool,
    path.resolve("problems", "sample-a-plus-b"),
    defaultProblemsDir(),
  );

  const start = new Date(Date.now() - 60 * 60 * 1000);
  const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const contestRes = await pool.query<{ id: string }>(
    `INSERT INTO contests (slug, title, start_at, end_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, start_at = EXCLUDED.start_at, end_at = EXCLUDED.end_at
     RETURNING id`,
    ["demo", "Demo Contest", start, end],
  );
  const contestId = Number(contestRes.rows[0]!.id);
  await pool.query(
    `INSERT INTO contest_problems (contest_id, problem_id, label)
     VALUES ($1, $2, $3)
     ON CONFLICT (contest_id, problem_id) DO UPDATE SET label = EXCLUDED.label`,
    [contestId, problem.problemId, "A"],
  );

  console.log("Demo seed complete:");
  console.log(`  admin / ${adminPassword}  (role: admin)`);
  console.log(`  demo  / ${userPassword}  (role: contestant)`);
  console.log(`  contest "Demo Contest" (#${contestId}) is open until ${end.toISOString()}`);
  console.log(`  problem "${problem.slug}" -> label A (${problem.tests} tests)`);
} finally {
  await pool.end();
}
