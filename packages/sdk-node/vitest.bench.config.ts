import { defineConfig } from "vitest/config";

// `pnpm bench`: SDK overhead benchmarks with budget assertions (docs/04 §Performance).
export default defineConfig({
  test: {
    include: ["bench/**/*.bench.test.ts"],
    testTimeout: 300_000,
    hookTimeout: 240_000,
    fileParallelism: false,
  },
});
