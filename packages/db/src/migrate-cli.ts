/** `pnpm db:migrate`: applies migrations to $DATABASE_URL. */
import { runMigrations } from "./migrate.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
await runMigrations(url);
console.log("migrations applied");
