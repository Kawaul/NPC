import { describe, expect, it } from "vitest";
import { buildScoreboard, overallVerdict, scoreSubtasks } from "./scoring";

describe("scoreSubtasks", () => {
  it("awards points only for subtasks that passed entirely", () => {
    expect(
      scoreSubtasks([
        { id: 1, points: 30, passed: true },
        { id: 2, points: 70, passed: false },
      ]),
    ).toEqual({ score: 30, maxScore: 100 });
  });

  it("handles no subtasks", () => {
    expect(scoreSubtasks([])).toEqual({ score: 0, maxScore: 0 });
  });
});

describe("overallVerdict", () => {
  it("returns CE for compile errors even if some tests would pass", () => {
    expect(overallVerdict({ compileError: true, testVerdicts: [], allSubtasksPassed: false })).toBe("CE");
  });

  it("returns AC only when all subtasks passed", () => {
    expect(overallVerdict({ testVerdicts: ["AC", "AC"], allSubtasksPassed: true })).toBe("AC");
  });

  it("returns the first failing verdict", () => {
    expect(overallVerdict({ testVerdicts: ["AC", "WA", "TLE"], allSubtasksPassed: false })).toBe("WA");
    expect(overallVerdict({ testVerdicts: ["AC", "AC"], allSubtasksPassed: false })).toBe("IE");
  });
});

describe("buildScoreboard", () => {
  const users = [
    { id: 1, username: "alice", displayName: "Alice" },
    { id: 2, username: "bob", displayName: "Bob" },
    { id: 3, username: "carol", displayName: "Carol" },
  ];
  const problems = [10, 20];

  it("keeps the best score per problem and sums them", () => {
    const rows = buildScoreboard(users, problems, [
      { id: 1, userId: 1, problemId: 10, score: 30, finishedAt: "2026-01-01T10:00:00Z" },
      { id: 2, userId: 1, problemId: 10, score: 100, finishedAt: "2026-01-01T11:00:00Z" },
      { id: 3, userId: 1, problemId: 10, score: 50, finishedAt: "2026-01-01T12:00:00Z" }, // worse, ignored
      { id: 4, userId: 2, problemId: 20, score: 70, finishedAt: "2026-01-01T10:30:00Z" },
    ]);
    const alice = rows.find((r) => r.userId === 1)!;
    expect(alice.total).toBe(100);
    expect(alice.problemScores).toEqual({ 10: 100, 20: 0 });
    // last improvement is the 100-point submission, not the later worse one
    expect(alice.lastImprovementAt).toBe("2026-01-01T11:00:00.000Z");
    expect(rows.map((r) => r.userId)).toEqual([1, 2, 3]);
  });

  it("breaks ties by earlier last improvement", () => {
    const rows = buildScoreboard(users, problems, [
      { id: 1, userId: 2, problemId: 10, score: 50, finishedAt: "2026-01-01T10:00:00Z" },
      { id: 2, userId: 1, problemId: 10, score: 50, finishedAt: "2026-01-01T10:05:00Z" },
    ]);
    expect(rows.map((r) => r.username)).toEqual(["bob", "alice", "carol"]);
    expect(rows[0]!.rank).toBe(1);
    expect(rows[1]!.rank).toBe(2);
  });

  it("shares a rank when total and last improvement are equal", () => {
    const t = "2026-01-01T10:00:00Z";
    const rows = buildScoreboard(users, problems, [
      { id: 1, userId: 1, problemId: 10, score: 50, finishedAt: t },
      { id: 2, userId: 2, problemId: 10, score: 50, finishedAt: t },
      { id: 3, userId: 3, problemId: 20, score: 10, finishedAt: "2026-01-01T11:00:00Z" },
    ]);
    expect(rows.map((r) => r.rank)).toEqual([1, 1, 3]);
  });

  it("puts users without submissions last, ordered by username", () => {
    const rows = buildScoreboard(users, problems, []);
    expect(rows.map((r) => r.username)).toEqual(["alice", "bob", "carol"]);
    expect(rows.every((r) => r.total === 0 && r.lastImprovementAt === null)).toBe(true);
  });
});
