import { timingSafeEqual } from "node:crypto";

/** Validate the `Authorization: Bearer <JUDGE_TOKEN>` header of judge routes. */
export function isJudgeAuthorized(req: Request): boolean {
  const expected = process.env.JUDGE_TOKEN;
  if (!expected) return false;
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const token = Buffer.from(header.slice("Bearer ".length), "utf8");
  const target = Buffer.from(expected, "utf8");
  if (token.length !== target.length) return false;
  return timingSafeEqual(token, target);
}
