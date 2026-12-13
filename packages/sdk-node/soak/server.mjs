// Soak target: an Express app with one vulnerable route per sink, run with the built SDK
// (node --import ../dist/register.js). Started by soak/run.mjs; not part of the package.
import { exec, execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFile, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patchborn } from "@patchborn/node";
import express from "express";
import pg from "pg";

const base = mkdtempSync(join(tmpdir(), "pb-soak-"));
mkdirSync(join(base, "files"));
writeFileSync(join(base, "files", "a.txt"), "hello");
const pool = process.env.DATABASE_URL
  ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 })
  : null;

// outbound target for /fetch (a "partner API" on loopback, allowlisted via the request)
const upstream = createServer((_q, r) => r.end("upstream")).listen(0, "127.0.0.1");
await new Promise((r) => upstream.once("listening", r));
const upstreamPort = upstream.address().port;

const app = express();
app.use(express.json());
app.get("/users", async (req, res, next) => {
  if (!pool) return res.json([]);
  const sort = typeof req.query.sort === "string" ? req.query.sort : "id";
  try {
    const r = await pool.query(`SELECT 1 AS id, 'a' AS name ORDER BY ${sort}`);
    res.json(r.rows);
  } catch (e) {
    next(e);
  }
});
app.get("/files", (req, res, next) => {
  readFile(join(base, "files", String(req.query.name ?? "a.txt")), "utf8", (e, d) =>
    e ? next(e) : res.send(d),
  );
});
app.post("/ping", (req, res, next) => {
  const host = String(req.body?.host ?? "x");
  if (req.query.safe) execFile("echo", [host], (e, out) => (e ? next(e) : res.send(out)));
  else exec(`echo ${host}`, (e, out) => (e ? next(e) : res.send(out)));
});
app.post("/fetch", async (req, res, next) => {
  try {
    const target = String(req.body?.url ?? `http://127.0.0.1:${upstreamPort}/`);
    res.send(await (await fetch(target)).text());
  } catch (e) {
    next(e);
  }
});
app.get("/status", (_q, res) => {
  globalThis.gc?.(); // measure retained memory, not garbage
  res.json({ sdk: patchborn.status(), mem: process.memoryUsage(), upstreamPort });
});
app.use(patchborn.expressErrorHandler());
app.use((err, _q, res, _n) => res.status(500).json({ error: String(err?.message ?? err) }));

const server = app.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => {
  process.stdout.write(`READY ${server.address().port}\n`);
});
