// Compat matrix app (CommonJS). Loaded with `node -r @patchborn/node/register app.cjs`.
const express = require(process.env.EXPRESS_PKG || "express");
const pg = require("pg");
const mysql = require("mysql2/promise");
const { exec } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { patchborn } = require("@patchborn/node");

const pool = new pg.Pool({ connectionString: process.env.PG_URL, max: 2 });
const my = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 2 });
const app = express();
app.use(express.json());
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

app.get("/health", (_req, res) =>
  res.json({
    ok: true,
    express: require(`${process.env.EXPRESS_PKG || "express"}/package.json`).version,
  }),
);
app.get(
  "/pg",
  wrap(async (req, res) =>
    res.json((await pool.query(`SELECT name FROM users ORDER BY ${req.query.sort}`)).rows),
  ),
);
app.get(
  "/my",
  wrap(async (req, res) =>
    res.json((await my.query(`SELECT id, name FROM products WHERE id = ${req.query.id}`))[0]),
  ),
);
app.post(
  "/exec",
  wrap(async (req, res) =>
    res.json({ out: (await promisify(exec)(`echo ${req.body.name}`)).stdout }),
  ),
);
app.get(
  "/file",
  wrap(async (req, res) =>
    res.send(await fs.readFile(path.join(__dirname, "files", req.query.name), "utf8")),
  ),
);
app.post(
  "/fetch",
  wrap(async (req, res) => res.send(await (await fetch(req.body.url)).text())),
);
app.get("/status", (_req, res) => res.json(patchborn.status()));
app.use(patchborn.expressErrorHandler());
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

const server = app.listen(0, "127.0.0.1", () => {
  process.stdout.write(`${JSON.stringify({ port: server.address().port })}\n`);
});
void http;
process.on("SIGTERM", () => process.exit(0));
