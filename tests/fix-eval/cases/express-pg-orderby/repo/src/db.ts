import type { Pool } from "pg";

let pool: Pool | undefined;

/** Lazily connected pool; tests replace `db.query`. */
export const db = {
  async query(text: string, params?: unknown[]) {
    if (!pool) {
      const pg = await import("pg");
      pool = new pg.default.Pool({ connectionString: process.env.DATABASE_URL });
    }
    return pool.query(text, params);
  },
};
