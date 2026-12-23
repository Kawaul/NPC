import { describe, expect, it } from "vitest";
import { checkOutput } from "./compare";

describe("token checker", () => {
  it("ignores whitespace differences", () => {
    expect(checkOutput("  1   2\r\n", "1 2", { kind: "token" })).toBe(true);
    expect(checkOutput("1\n2\n", "1 2\n", { kind: "token" })).toBe(true);
  });
  it("rejects different token counts and values", () => {
    expect(checkOutput("1 2 3", "1 2", { kind: "token" })).toBe(false);
    expect(checkOutput("1 3", "1 2", { kind: "token" })).toBe(false);
    expect(checkOutput("", "0", { kind: "token" })).toBe(false);
  });
  it("treats empty output and blank expected output as equal", () => {
    expect(checkOutput("\n", "  \n", { kind: "token" })).toBe(true);
  });
});

describe("exact checker", () => {
  it("keeps internal whitespace significant", () => {
    expect(checkOutput("1  2", "1 2", { kind: "exact" })).toBe(false);
    expect(checkOutput("1 2\r\n", "1 2", { kind: "exact" })).toBe(true);
  });
});

describe("float checker", () => {
  const opts = { kind: "float" as const, floatEpsilon: 1e-6 };
  it("accepts numbers within epsilon", () => {
    expect(checkOutput("3.1415926\n", "3.1415927\n", opts)).toBe(true);
    expect(checkOutput("0.0000001", "0", opts)).toBe(true);
  });
  it("rejects numbers outside epsilon", () => {
    expect(checkOutput("3.142", "3.1415927", opts)).toBe(false);
  });
  it("requires non-numeric tokens to match exactly", () => {
    expect(checkOutput("YES", "YES", opts)).toBe(true);
    expect(checkOutput("YES", "NO", opts)).toBe(false);
    expect(checkOutput("NaN", "NaN", opts)).toBe(true);
  });
});
