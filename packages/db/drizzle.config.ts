import { defineConfig } from "drizzle-kit";

// Generates SQL migrations from src/schema. RLS, roles, partitioning and functions live in
// hand-written migrations (see migrations/*_rls.sql), applied by the same migrator.
export default defineConfig({
  dialect: "postgresql",
  casing: "snake_case",
  schema: "./src/schema/index.ts",
  out: "./migrations",
});
