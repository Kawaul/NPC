import type { Verdict } from "./verdicts";

export interface SubtaskOutcome {
  id: number;
  points: number;
  passed: boolean;
}

/**
 * IOI-style subtask scoring: a subtask's points are awarded only when every
 * test in it passes.
 */
export function scoreSubtasks(outcomes: readonly SubtaskOutcome[]): {
  score: number;
  maxScore: number;
} {
  let score = 0;
  let maxScore = 0;
  for (const s of outcomes) {
    maxScore += s.points;
    if (s.passed) score += s.points;
  }
  return { score, maxScore };
}

/**
 * Overall submission verdict.
 * - CE wins over everything when the program failed the syntax check.
 * - AC only when every subtask passed.
 * - Otherwise the first failing test verdict, in execution order.
 */
export function overallVerdict(args: {
  compileError?: boolean;
  testVerdicts: readonly Verdict[];
  allSubtasksPassed: boolean;
}): Verdict {
  if (args.compileError) return "CE";
  if (args.allSubtasksPassed) return "AC";
  return args.testVerdicts.find((v) => v !== "AC") ?? "IE";
}

export interface ScoreboardUser {
  id: number;
  username: string;
  displayName: string;
}

export interface ScoreboardSubmission {
  id: number;
  userId: number;
  problemId: number;
  score: number;
  /** When the submission finished judging (ISO string or Date). */
  finishedAt: string | Date;
}

export interface ScoreboardRow {
  rank: number;
  userId: number;
  username: string;
  displayName: string;
  total: number;
  problemScores: Record<number, number>;
  /** Time of the last submission that increased the contestant's total. */
  lastImprovementAt: string | null;
}

function toEpoch(v: string | Date): number {
  return v instanceof Date ? v.getTime() : Date.parse(v);
}

/**
 * Build an IOI-style scoreboard:
 * - Each contestant's score for a problem is their best score on it.
 * - Total = sum of best problem scores.
 * - Tie-break: earlier last-improvement time ranks higher, then username.
 * - Contestants with equal total and equal last-improvement time share a rank.
 */
export function buildScoreboard(
  users: readonly ScoreboardUser[],
  problemIds: readonly number[],
  submissions: readonly ScoreboardSubmission[],
): ScoreboardRow[] {
  const ordered = [...submissions].sort(
    (a, b) => toEpoch(a.finishedAt) - toEpoch(b.finishedAt) || a.id - b.id,
  );

  const state = new Map<number, { best: Map<number, number>; total: number; last: number | null }>();
  for (const u of users) state.set(u.id, { best: new Map(), total: 0, last: null });

  for (const s of ordered) {
    const st = state.get(s.userId);
    if (!st) continue;
    const prev = st.best.get(s.problemId) ?? 0;
    if (s.score > prev) {
      st.best.set(s.problemId, s.score);
      st.total += s.score - prev;
      st.last = toEpoch(s.finishedAt);
    }
  }

  const rows: Array<Omit<ScoreboardRow, "rank"> & { lastEpoch: number | null }> = users.map((u) => {
    const st = state.get(u.id)!;
    const problemScores: Record<number, number> = {};
    for (const pid of problemIds) problemScores[pid] = st.best.get(pid) ?? 0;
    return {
      userId: u.id,
      username: u.username,
      displayName: u.displayName,
      total: st.total,
      problemScores,
      lastImprovementAt: st.last === null ? null : new Date(st.last).toISOString(),
      lastEpoch: st.last,
    };
  });

  rows.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    const al = a.lastEpoch;
    const bl = b.lastEpoch;
    if (al !== bl) {
      if (al === null) return 1;
      if (bl === null) return -1;
      return al - bl;
    }
    return a.username.localeCompare(b.username);
  });

  const ranked: ScoreboardRow[] = [];
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    const tied = prev !== undefined && prev.total === row.total && prev.lastEpoch === row.lastEpoch;
    const rank = tied ? ranked[i - 1]!.rank : i + 1;
    const { lastEpoch: _drop, ...rest } = row;
    ranked.push({ ...rest, rank });
  });
  return ranked;
}
