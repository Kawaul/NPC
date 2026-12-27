import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadProblemPackage, ProblemFormatError } from "./loader";
import { problemYamlSchema } from "./schema";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

const valid = {
  slug: "a-plus-b",
  title: "A + B",
  time_limit_ms: 2000,
  memory_limit_mb: 256,
  checker: "token",
  subtasks: [
    { id: "s1", points: 30, tests: ["01", "02"] },
    { id: "s2", points: 70, tests: ["03"] },
  ],
};

describe("problemYamlSchema", () => {
  it("applies defaults", () => {
    const parsed = problemYamlSchema.parse(valid);
    expect(parsed.languages).toEqual(["python3"]);
    expect(parsed.float_epsilon).toBeUndefined();
  });

  it("rejects duplicate test keys across subtasks", () => {
    const bad = {
      ...valid,
      subtasks: [
        { id: "s1", points: 30, tests: ["01"] },
        { id: "s2", points: 70, tests: ["01"] },
      ],
    };
    const result = problemYamlSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it("requires float_epsilon for the float checker", () => {
    expect(problemYamlSchema.safeParse({ ...valid, checker: "float" }).success).toBe(false);
    expect(
      problemYamlSchema.safeParse({ ...valid, checker: "float", float_epsilon: 1e-6 }).success,
    ).toBe(true);
  });

  it("rejects unsupported languages", () => {
    expect(
      problemYamlSchema.safeParse({ ...valid, languages: ["cobol"] }).success,
    ).toBe(false);
    expect(
      problemYamlSchema.safeParse({ ...valid, languages: [] }).success,
    ).toBe(false);
  });

  it("rejects bad slugs and zero-point subtasks", () => {
    expect(problemYamlSchema.safeParse({ ...valid, slug: "Bad Slug" }).success).toBe(false);
    expect(
      problemYamlSchema.safeParse({
        ...valid,
        subtasks: [{ id: "s1", points: 0, tests: ["01"] }],
      }).success,
    ).toBe(false);
  });
});

describe("loadProblemPackage", () => {
  it("loads the bundled sample problem", async () => {
    const loaded = await loadProblemPackage(path.join(repoRoot, "problems", "sample-a-plus-b"));
    expect(loaded.meta.slug).toBe("sample-a-plus-b");
    expect(loaded.meta.subtasks).toHaveLength(2);
    expect(Object.keys(loaded.tests)).toHaveLength(6);
    expect(loaded.statement.length).toBeGreaterThan(0);
    expect(loaded.tests["01"]!.input.toString("utf8").trim()).toBe("1 2");
    expect(loaded.tests["01"]!.expected.toString("utf8").trim()).toBe("3");
  });

  it("throws a helpful error when files are missing", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "npc-problem-"));
    try {
      await mkdir(path.join(dir, "tests"));
      await writeFile(
        path.join(dir, "problem.yaml"),
        `slug: x\ntitle: X\ntime_limit_ms: 1000\nmemory_limit_mb: 128\nsubtasks:\n  - id: s1\n    points: 10\n    tests: ["01"]\n`,
      );
      await expect(loadProblemPackage(dir)).rejects.toBeInstanceOf(ProblemFormatError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
