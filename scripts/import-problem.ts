import path from "node:path";
import { defaultProblemsDir } from "@npc/db";
import { importProblem } from "./_import";
import { createPool } from "./_env";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: npm run import-problem -- <path-to-problem-package>");
  process.exit(1);
}

const pool = createPool();
try {
  const result = await importProblem(pool, path.resolve(dir), defaultProblemsDir());
  console.log(
    `Imported "${result.slug}" (#${result.problemId}): ${result.subtasks} subtasks, ${result.tests} tests`,
  );
  console.log(`Test data copied to ${result.destDir}`);
} finally {
  await pool.end();
}
