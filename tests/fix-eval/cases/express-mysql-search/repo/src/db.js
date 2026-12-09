let pool;

/** Lazily connected pool; tests replace `db.query`. */
const db = {
  async query(sql, params) {
    if (!pool) pool = require("mysql2/promise").createPool(process.env.DATABASE_URL);
    return pool.query(sql, params);
  },
};

module.exports = { db };
