// Compat matrix Fastify app (CommonJS). `node -r @patchborn/node/register fastify-app.cjs`.
const { exec } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");
const { isPatchbornBlockedError, patchborn } = require("@patchborn/node");
const mysql = require("mysql2/promise");
const pg = require("pg");

const pkg = process.env.FASTIFY_PKG || "fastify";
const Fastify = require(pkg);
const pool = new pg.Pool({ connectionString: process.env.PG_URL, max: 2 });
const my = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 2 });
const app = Fastify();
app.setErrorHandler((err, _req, reply) =>
  reply.code(isPatchbornBlockedError(err) ? 403 : 500).send({ error: err.message }),
);

app.get("/health", async () => ({ ok: true, framework: require(`${pkg}/package.json`).version }));
app.get(
  "/pg",
  async (req) => (await pool.query(`SELECT name FROM users ORDER BY ${req.query.sort}`)).rows,
);
app.get(
  "/my",
  async (req) => (await my.query(`SELECT id, name FROM products WHERE id = ${req.query.id}`))[0],
);
app.post("/exec", async (req) => ({
  out: (await promisify(exec)(`echo ${req.body.name}`)).stdout,
}));
app.get("/file/:name", async (req) =>
  readFile(path.join(__dirname, "files", req.params.name), "utf8"),
);
app.post("/fetch", async (req) => (await fetch(req.body.url)).text());
app.get("/status", async () => patchborn.status());

app.listen({ port: 0, host: "127.0.0.1" }).then(() => {
  process.stdout.write(`${JSON.stringify({ port: app.server.address().port })}\n`);
});
