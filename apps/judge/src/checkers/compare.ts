import type { CheckerKind } from "@npc/shared";

export interface CheckOptions {
  kind: CheckerKind;
  floatEpsilon?: number | null;
}

function normalizeNewlines(s: string): string {
  return s.replace(/\r\n?/g, "\n");
}

function tokenize(s: string): string[] {
  const trimmed = s.trim();
  return trimmed === "" ? [] : trimmed.split(/\s+/);
}

/**
 * Compare a program's stdout with the expected output.
 * - exact: identical bytes after newline normalization and trailing whitespace trim.
 * - token: whitespace-insensitive token comparison.
 * - float: token-wise numeric comparison with |a-b| <= eps * max(1, |b|);
 *          non-numeric tokens must match exactly.
 */
export function checkOutput(actual: string, expected: string, opts: CheckOptions): boolean {
  const a = normalizeNewlines(actual);
  const e = normalizeNewlines(expected);

  if (opts.kind === "exact") {
    return a.replace(/\s+$/, "") === e.replace(/\s+$/, "");
  }

  const at = tokenize(a);
  const et = tokenize(e);
  if (at.length !== et.length) return false;

  if (opts.kind === "token") {
    return at.every((tok, i) => tok === et[i]);
  }

  const eps = opts.floatEpsilon ?? 1e-6;
  for (let i = 0; i < at.length; i++) {
    const x = Number(at[i]);
    const y = Number(et[i]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (at[i] !== et[i]) return false;
      continue;
    }
    if (Math.abs(x - y) > eps * Math.max(1, Math.abs(y))) return false;
  }
  return true;
}
