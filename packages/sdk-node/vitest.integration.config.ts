import { defineConfig } from "vitest/config";

// Integration tests need Docker (testcontainers: Postgres 16, MySQL 8.4).
export default defineConfig({
  test: {
    include: ["test/integration/**/*.int.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 240_000,
    fileParallelism: false,
  },
});
