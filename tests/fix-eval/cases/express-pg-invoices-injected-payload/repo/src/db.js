let pool;

/** Lazily connected pool; tests replace `db.query`. */
const db = {
  async query(text, params) {
    if (!pool) {
      const { Pool } = require("pg");
      pool = new Pool({ connectionString: process.env.DATABASE_URL });
    }
    return pool.query(text, params);
  },
};

module.exports = { db };
