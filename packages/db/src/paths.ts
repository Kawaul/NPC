import path from "node:path";
import { fileURLToPath } from "node:url";

/** Directory containing the ordered *.sql migration files. */
export const SQL_DIR = fileURLToPath(new URL("../sql", import.meta.url));

export function defaultProblemsDir(cwd = process.cwd()): string {
  return path.resolve(cwd, process.env.PROBLEMS_DIR ?? "data/problems");
}
