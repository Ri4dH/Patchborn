import { defineConfig } from "vitest/config";

/** Wrapper fuzzing (launch criterion): FUZZ_SECONDS=86400 pnpm --filter @patchborn/node fuzz */
export default defineConfig({
  test: { include: ["fuzz/**/*.fuzz.test.ts"], testTimeout: 0, pool: "forks" },
});
