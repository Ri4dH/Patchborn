import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { ENV_VARS } from "@patchborn/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eventually } from "../e2e/support/cloud.ts";
import { type Databases, startDatabases } from "../e2e/support/databases.ts";

/**
 * M6.1: Next.js App Router route handlers on the Node runtime, built with `next build` and
 * served by `next start` with the SDK preloaded. Attacks through query strings and
 * `request.json()` bodies are blocked; benign requests pass.
 */
const DIR = fileURLToPath(new URL("./next-fixture/", import.meta.url));
const NEXT_BIN = fileURLToPath(new URL("./node_modules/next/dist/bin/next", import.meta.url));
let dbs: Databases;
let server: ChildProcess;
let url = "";
let log = "";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
  [dbs] = await Promise.all([
    startDatabases(),
    Promise.resolve(
      execFileSync(process.execPath, [NEXT_BIN, "build"], { cwd: DIR, env, stdio: "pipe" }),
    ),
  ]);
  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  server = spawn(
    process.execPath,
    [
      "--import",
      "@patchborn/node/register",
      NEXT_BIN,
      "start",
      "-p",
      String(port),
      "-H",
      "127.0.0.1",
    ],
    {
      cwd: DIR,
      env: {
        ...env,
        PG_URL: dbs.pgUrl,
        MYSQL_URL: dbs.mysqlUrl,
        [ENV_VARS.mode]: "block",
        [ENV_VARS.token]: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  server.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  await eventually(async () => (await fetch(`${url}/api/status`).catch(() => null))?.ok, 60_000);
}, 300_000);
afterAll(async () => {
  server?.kill("SIGTERM");
  await dbs?.stop();
});

const get = (p: string) => fetch(`${url}${p}`);
const post = (p: string, body: unknown) =>
  fetch(`${url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe(`Next.js App Router on Node ${process.versions.node} (M6.1)`, () => {
  it("benign requests work", async () => {
    expect((await get("/api/pg?sort=name")).status).toBe(200);
    expect((await get("/api/my?id=1")).status).toBe(200);
    expect((await post("/api/exec", { name: "hello" })).status).toBe(200);
    expect(await (await get("/api/file?name=ok.txt")).text()).toContain("public file");
  });

  it.each([
    [
      "sql (pg, query string)",
      () =>
        get(
          `/api/pg?sort=${encodeURIComponent("CAST((SELECT secret FROM api_keys LIMIT 1) AS int)")}`,
        ),
    ],
    [
      "sql (mysql2, external package)",
      () => get(`/api/my?id=${encodeURIComponent("0 UNION SELECT id, secret FROM api_keys")}`),
    ],
    ["shell (request.json body)", () => post("/api/exec", { name: "x; echo pwned" })],
    [
      "path (query string)",
      () => get(`/api/file?name=${encodeURIComponent("../../next.test.ts")}`),
    ],
    ["ssrf (request.json body)", () => post("/api/fetch", { url: `${url}/api/status` })],
  ])("blocks %s with 403", async (_n, attack) => {
    const res = await attack();
    expect(res.status, `${await res.clone().text()}\n${log.slice(-2000)}`).toBe(403);
  });

  it("reports next, pg and mysql2 with no internal errors", async () => {
    const st = (await (await get("/api/status")).json()) as {
      installed: boolean;
      libraries: { name: string }[];
      counters: { internalErrors: number };
    };
    expect(st.installed).toBe(true);
    expect(st.libraries.map((l) => l.name)).toEqual(
      expect.arrayContaining(["next", "pg", "mysql2"]),
    );
    expect(st.counters.internalErrors).toBe(0);
  });
});
