// Compat matrix Fastify app (ESM). `node --import @patchborn/node/register fastify-app.mjs`.
import { exec } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { isPatchbornBlockedError, patchborn } from "@patchborn/node";
import fastify5 from "fastify";
import fastify4 from "fastify4";
import mysql from "mysql2/promise";
import pg from "pg";

const pkg = process.env.FASTIFY_PKG || "fastify";
const Fastify = pkg === "fastify4" ? fastify4 : fastify5;
const dir = path.dirname(fileURLToPath(import.meta.url));
const pool = new pg.Pool({ connectionString: process.env.PG_URL, max: 2 });
const my = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 2 });
const app = Fastify();
app.setErrorHandler((err, _req, reply) =>
  reply.code(isPatchbornBlockedError(err) ? 403 : 500).send({ error: err.message }),
);

app.get("/health", async () => ({
  ok: true,
  framework: createRequire(import.meta.url)(`${pkg}/package.json`).version,
}));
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
app.get("/file/:name", async (req) => readFile(path.join(dir, "files", req.params.name), "utf8"));
app.post("/fetch", async (req) => (await fetch(req.body.url)).text());
app.get("/status", async () => patchborn.status());

await app.listen({ port: 0, host: "127.0.0.1" });
process.stdout.write(`${JSON.stringify({ port: app.server.address().port })}\n`);
