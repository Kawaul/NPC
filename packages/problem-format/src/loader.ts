import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { problemYamlSchema, type ProblemMeta } from "./schema";

export interface LoadedProblem {
  meta: ProblemMeta;
  statement: string;
  /** test key -> input/expected file contents */
  tests: Record<string, { input: Buffer; expected: Buffer }>;
}

export class ProblemFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProblemFormatError";
  }
}

async function readText(file: string, label: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    throw new ProblemFormatError(`missing ${label}: ${file}`);
  }
}

async function readBin(file: string, label: string): Promise<Buffer> {
  try {
    return await readFile(file);
  } catch {
    throw new ProblemFormatError(`missing ${label}: ${file}`);
  }
}

/**
 * Load and validate a problem package directory:
 *
 *   <dir>/problem.yaml
 *   <dir>/statement.md
 *   <dir>/tests/<key>.in
 *   <dir>/tests/<key>.out
 */
export async function loadProblemPackage(dir: string): Promise<LoadedProblem> {
  const raw = await readText(path.join(dir, "problem.yaml"), "problem.yaml");
  let doc: unknown;
  try {
    doc = parse(raw);
  } catch (err) {
    throw new ProblemFormatError(`problem.yaml is not valid YAML: ${(err as Error).message}`);
  }
  const parsed = problemYamlSchema.safeParse(doc);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new ProblemFormatError(`invalid problem.yaml: ${issues}`);
  }
  const meta = parsed.data;
  const statement = await readText(path.join(dir, "statement.md"), "statement.md");

  const tests: LoadedProblem["tests"] = {};
  for (const st of meta.subtasks) {
    for (const key of st.tests) {
      const input = await readBin(path.join(dir, "tests", `${key}.in`), `tests/${key}.in`);
      const expected = await readBin(path.join(dir, "tests", `${key}.out`), `tests/${key}.out`);
      tests[key] = { input, expected };
    }
  }
  return { meta, statement, tests };
}
