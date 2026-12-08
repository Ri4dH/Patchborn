// Realistic Express app for the per-request overhead benchmark: 5 queries per request,
// parameterized values plus one allowlisted ORDER BY (so the SDK does real work).
const express = require("express");
const pg = require("pg");

const pool = new pg.Pool({ connectionString: process.env.BENCH_PG_URL, max: 10 });
const app = express();
app.use(express.json());
app.use("/static", express.static(require("node:path").join(__dirname, "public")));
const SORTS = new Set(["name", "id", "email"]);

app.get("/orders", async (req, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const sort = SORTS.has(req.query.sort) ? req.query.sort : "id";
    const [a, b, c, d, e] = await Promise.all([
      pool.query("SELECT id, name FROM users WHERE name = $1", [q]),
      pool.query(`SELECT id, name FROM users ORDER BY ${sort} LIMIT 5`),
      pool.query("SELECT count(*)::int AS n FROM users"),
      pool.query("SELECT id FROM users WHERE email LIKE $1 LIMIT 3", [`%${q}%`]),
      pool.query("SELECT now() AS t"),
    ]);
    res.json({ a: a.rowCount, b: b.rows, c: c.rows[0], d: d.rowCount, e: e.rowCount });
  } catch (err) {
    next(err);
  }
});
app.get("/rss", (_req, res) => {
  global.gc?.();
  const m = process.memoryUsage();
  res.json({ rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external });
});

const server = app.listen(0, "127.0.0.1", () => {
  process.stdout.write(`${JSON.stringify({ port: server.address().port })}\n`);
});
process.on("SIGTERM", () => server.close(() => pool.end().then(() => process.exit(0))));
