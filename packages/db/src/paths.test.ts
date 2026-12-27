import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultProblemsDir } from "./paths";

const original = {
  PROBLEMS_DIR: process.env.PROBLEMS_DIR,
  NPC_PROBLEMS_DIR: process.env.NPC_PROBLEMS_DIR,
};

afterEach(() => {
  for (const key of ["PROBLEMS_DIR", "NPC_PROBLEMS_DIR"] as const) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

describe("defaultProblemsDir", () => {
  it("defaults to data/problems", () => {
    delete process.env.PROBLEMS_DIR;
    delete process.env.NPC_PROBLEMS_DIR;
    expect(defaultProblemsDir("work")).toBe(path.resolve("work", "data/problems"));
  });

  it("falls back to the judge worker's NPC_PROBLEMS_DIR", () => {
    delete process.env.PROBLEMS_DIR;
    process.env.NPC_PROBLEMS_DIR = "judge-data";
    expect(defaultProblemsDir("work")).toBe(path.resolve("work", "judge-data"));
  });

  it("prefers an explicit PROBLEMS_DIR", () => {
    process.env.PROBLEMS_DIR = "script-data";
    process.env.NPC_PROBLEMS_DIR = "judge-data";
    expect(defaultProblemsDir("work")).toBe(path.resolve("work", "script-data"));
  });
});
