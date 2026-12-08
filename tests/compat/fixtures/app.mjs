// Compat matrix app (ESM). Loaded with `node --import @patchborn/node/register app.mjs`.
import { exec } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { patchborn } from "@patchborn/node";
import express5 from "express";
import express4 from "express4";
import mysql from "mysql2/promise";
import pg from "pg";

const pkg = process.env.EXPRESS_PKG || "express";
const express = pkg === "express4" ? express4 : express5;
const dir = path.dirname(fileURLToPath(import.meta.url));
const pool = new pg.Pool({ connectionString: process.env.PG_URL, max: 2 });
const my = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 2 });
const app = express();
app.use(express.json());
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

app.get("/health", (_req, res) =>
  res.json({ ok: true, express: createRequire(import.meta.url)(`${pkg}/package.json`).version }),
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
    res.send(await readFile(path.join(dir, "files", req.query.name), "utf8")),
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
process.on("SIGTERM", () => process.exit(0));
