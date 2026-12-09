let pool;

/** Lazily connected pool; tests replace `db.query`. */
export const db = {
  async query(text, params) {
    if (!pool) {
      const pg = await import("pg");
      pool = new pg.default.Pool({ connectionString: process.env.DATABASE_URL });
    }
    return pool.query(text, params);
  },
};
