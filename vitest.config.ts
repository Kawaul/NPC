import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const fromRoot = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: "@npc/shared/crypto", replacement: fromRoot("./packages/shared/src/crypto.ts") },
      { find: "@npc/shared", replacement: fromRoot("./packages/shared/src/index.ts") },
      { find: "@npc/problem-format", replacement: fromRoot("./packages/problem-format/src/index.ts") },
      { find: "@npc/db", replacement: fromRoot("./packages/db/src/index.ts") },
    ],
  },
  test: {
    environment: "node",
    include: [
      "packages/*/src/**/*.test.ts",
      "apps/judge/src/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
    ],
  },
});
