import { z } from "zod";
import { CHECKERS, LANGUAGES } from "@npc/shared";

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const KEY_RE = /^[A-Za-z0-9_-]+$/;

export const subtaskSchema = z.object({
  id: z.string().regex(KEY_RE, "subtask id may only contain letters, digits, '_' and '-'"),
  points: z.number().int().min(1).max(1000),
  tests: z.array(z.string().regex(KEY_RE, "test key may only contain letters, digits, '_' and '-'")).min(1),
});

export const problemYamlSchema = z
  .object({
    slug: z.string().regex(SLUG_RE, "slug must be lowercase words separated by hyphens"),
    title: z.string().min(1).max(200),
    time_limit_ms: z.number().int().min(100).max(60_000),
    memory_limit_mb: z.number().int().min(32).max(4096),
    checker: z.enum(CHECKERS).default("token"),
    float_epsilon: z.number().positive().max(1).optional(),
    languages: z.array(z.enum(LANGUAGES)).min(1).default(["python3"]),
    subtasks: z.array(subtaskSchema).min(1),
  })
  .superRefine((p, ctx) => {
    if (p.checker === "float" && p.float_epsilon === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["float_epsilon"],
        message: 'checker "float" requires float_epsilon',
      });
    }
    const subtaskIds = new Set<string>();
    const testKeys = new Set<string>();
    p.subtasks.forEach((st, i) => {
      if (subtaskIds.has(st.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["subtasks", i, "id"],
          message: `duplicate subtask id "${st.id}"`,
        });
      }
      subtaskIds.add(st.id);
      st.tests.forEach((key, j) => {
        if (testKeys.has(key)) {
          ctx.addIssue({
            code: "custom",
            path: ["subtasks", i, "tests", j],
            message: `duplicate test key "${key}" (a test may belong to only one subtask)`,
          });
        }
        testKeys.add(key);
      });
    });
  });

export type ProblemMeta = z.infer<typeof problemYamlSchema>;
