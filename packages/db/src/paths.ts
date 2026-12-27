import path from "node:path";
import { fileURLToPath } from "node:url";

/** Directory containing the ordered *.sql migration files. */
export const SQL_DIR = fileURLToPath(new URL("../sql", import.meta.url));

export function defaultProblemsDir(cwd = process.cwd()): string {
  // PROBLEMS_DIR is the explicit override for scripts; fall back to the same
  // NPC_PROBLEMS_DIR used by the judge worker so import + judge stay in sync.
  return path.resolve(cwd, process.env.PROBLEMS_DIR ?? process.env.NPC_PROBLEMS_DIR ?? "data/problems");
}
