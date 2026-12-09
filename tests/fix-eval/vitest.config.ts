import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // dataset checks spawn test runners per case
    testTimeout: 180_000,
    hookTimeout: 60_000,
    // each case spawns runner processes; keep CPU for the other packages under `pnpm test`
    maxConcurrency: 2,
  },
});
