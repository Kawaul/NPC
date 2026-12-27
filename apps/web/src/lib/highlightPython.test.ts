import { describe, expect, it } from "vitest";
import { tokenizePython, type PythonTokenKind } from "./highlightPython";

function kindsOf(src: string, text: string): PythonTokenKind[] {
  return tokenizePython(src)
    .filter((t) => t.text === text)
    .map((t) => t.kind);
}

describe("tokenizePython", () => {
  it("always round-trips the original source", () => {
    const samples = [
      "",
      "import sys\n\ndef main():\n    print('hi')\n",
      'x = """multi\nline # not comment"""  # real comment\n',
      "s = 'unterminated\nnext = 1\n",
      "if a and not b:\n\treturn 0x1F + 3.14e-2\n",
    ];
    for (const src of samples) {
      expect(tokenizePython(src).map((t) => t.text).join("")).toBe(src);
    }
  });

  it("colors keywords, control flow, constants and builtins", () => {
    const src = "import sys\ndef solve(x):\n    if x is None:\n        print(True, len(x))\n    return x\n";
    expect(kindsOf(src, "import")).toEqual(["kw"]);
    expect(kindsOf(src, "def")).toEqual(["kw"]);
    expect(kindsOf(src, "if")).toEqual(["ctrl"]);
    expect(kindsOf(src, "is")).toEqual(["ctrl"]);
    expect(kindsOf(src, "return")).toEqual(["ctrl"]);
    expect(kindsOf(src, "None")).toEqual(["const"]);
    expect(kindsOf(src, "True")).toEqual(["const"]);
    expect(kindsOf(src, "solve")).toEqual(["fn"]);
    expect(kindsOf(src, "print")).toEqual(["fn"]);
    expect(kindsOf(src, "len")).toEqual(["fn"]);
    expect(kindsOf(src, "sys")).toEqual(["mod"]);
    expect(kindsOf(src, "x").every((k) => k === "id")).toBe(true);
  });

  it("colors classes, methods, decorators, strings, numbers and comments", () => {
    const src = [
      "from collections import deque",
      "",
      "@staticmethod",
      "def helper(n: int) -> int:",
      "    # add",
      "    return n + 1",
      "",
      "class Solver:",
      "    def run(self):",
      '        msg = f"value {helper(2)}"',
      "        return msg, 0x1F, 3.14",
    ].join("\n");
    const tokens = tokenizePython(src);
    expect(tokens.find((t) => t.text === "collections")?.kind).toBe("mod");
    expect(tokens.find((t) => t.text === "deque")?.kind).toBe("mod");
    expect(tokens.find((t) => t.text === "@staticmethod")?.kind).toBe("dec");
    expect(tokens.find((t) => t.text === "Solver")?.kind).toBe("cls");
    // Forward reference to helper() is recognized as a function call.
    expect(tokens.filter((t) => t.text === "helper").every((t) => t.kind === "fn")).toBe(true);
    expect(tokens.find((t) => t.text === "# add")?.kind).toBe("com");
    expect(tokens.find((t) => t.text === 'f"value {helper(2)}"')?.kind).toBe("str");
    expect(tokens.filter((t) => t.kind === "num").map((t) => t.text)).toEqual(["1", "0x1F", "3.14"]);
  });

  it("does not treat # inside a string or triple-quoted string as a comment", () => {
    const src = 'a = "# not a comment"\nb = """x # y"""\n# tail';
    const tokens = tokenizePython(src);
    expect(tokens.filter((t) => t.kind === "com").map((t) => t.text)).toEqual(["# tail"]);
    expect(tokens.filter((t) => t.kind === "str").map((t) => t.text)).toEqual([
      '"# not a comment"',
      '"""x # y"""',
    ]);
  });
});
