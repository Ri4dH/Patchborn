import type { Express, Request, Response } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sqlDetector } from "../../src/detectors/sql.js";
import { BLOCKED_CODE, isPatchbornBlockedError } from "../../src/errors.js";
import { isWrapped } from "../../src/util/patch.js";
import { type Databases, startDatabases } from "../helpers/containers.js";
import { listen } from "../helpers/express-server.js";
import { installForTest, requireCjs, setMode } from "../helpers/sdk.js";

// Install before any driver is loaded so require-in-the-middle sees them.
const { agent, events } = installForTest();
const express = requireCjs("express") as typeof import("express");
const pg = requireCjs("pg") as typeof import("pg");
const mysql = requireCjs("mysql2") as typeof import("mysql2");
const mysqlPromise = requireCjs("mysql2/promise") as typeof import("mysql2/promise");

type Runner = (input: string) => Promise<unknown>;

let dbs: Databases;
let server: { url: string; close: () => Promise<void> };
let pgPool: import("pg").Pool;
let myPool: import("mysql2/promise").Pool;
let myCbPool: import("mysql2").Pool;

const pgSql = (sort: string) => `SELECT name FROM users ORDER BY ${sort}`;
const mySql = (id: string) => `SELECT id, name FROM products WHERE id = ${id}`;

const runners: Record<string, Runner> = {
  "pg pool promise": (s) => pgPool.query(pgSql(s)).then((r) => r.rows),
  "pg pool config object": (s) => pgPool.query({ text: pgSql(s) }).then((r) => r.rows),
  "pg pool callback": (s) =>
    new Promise((resolve, reject) => {
      pgPool.query(pgSql(s), (err: Error | null, r: { rows: unknown[] }) =>
        err ? reject(err) : resolve(r.rows),
      );
    }),
  "pg client promise": async (s) => {
    const client = await pgPool.connect();
    try {
      return (await client.query(pgSql(s))).rows;
    } finally {
      client.release();
    }
  },
  "pg standalone client": async (s) => {
    const client = new pg.Client({ connectionString: dbs.pgUrl });
    await client.connect();
    try {
      return (await client.query(pgSql(s))).rows;
    } finally {
      await client.end();
    }
  },
  "mysql2 promise pool query": (s) => myPool.query(mySql(s)).then(([rows]) => rows),
  "mysql2 promise pool execute": (s) => myPool.execute(mySql(s)).then(([rows]) => rows),
  "mysql2 callback pool": (s) =>
    new Promise((resolve, reject) => {
      myCbPool.query(mySql(s), (err, rows) => (err ? reject(err) : resolve(rows)));
    }),
  "mysql2 callback connection": (s) =>
    new Promise((resolve, reject) => {
      const conn = mysql.createConnection(dbs.mysqlUrl);
      conn.query(mySql(s), (err, rows) => {
        conn.end();
        if (err) reject(err);
        else resolve(rows);
      });
    }),
};

const ATTACK: Record<string, string> = {
  pg: "CAST((SELECT secret FROM api_keys LIMIT 1) AS int)",
  my: "0 UNION SELECT id, secret FROM api_keys",
};
const BENIGN: Record<string, string> = { pg: "name", my: "1" };
const kind = (name: string) => (name.startsWith("pg") ? "pg" : "my");

beforeAll(async () => {
  dbs = await startDatabases();
  pgPool = new pg.Pool({ connectionString: dbs.pgUrl, max: 2 });
  myPool = mysqlPromise.createPool({ uri: dbs.mysqlUrl, connectionLimit: 2 });
  myCbPool = mysql.createPool({ uri: dbs.mysqlUrl, connectionLimit: 2 });
  const app: Express = express();
  app.get("/run/:runner", async (req: Request, res: Response) => {
    const runner = runners[String(req.params.runner)];
    try {
      res.json({ rows: await runner?.(String(req.query.v)) });
    } catch (err) {
      res.json({
        error: {
          name: (err as Error).name,
          message: (err as Error).message,
          code: (err as { code?: unknown }).code,
          blocked: isPatchbornBlockedError(err),
        },
      });
    }
  });
  server = await listen(app);
});

afterAll(async () => {
  await server?.close();
  await Promise.allSettled([pgPool?.end(), myPool?.end(), new Promise((r) => myCbPool?.end(r))]);
  await dbs?.stop();
});

beforeEach(() => {
  events.length = 0;
  setMode(agent, "monitor");
  vi.restoreAllMocks();
});

async function call(
  runner: string,
  v: string,
): Promise<{ rows?: unknown[]; error?: { code: unknown; blocked: boolean } }> {
  const res = await fetch(
    `${server.url}/run/${encodeURIComponent(runner)}?v=${encodeURIComponent(v)}`,
  );
  return (await res.json()) as { rows?: unknown[]; error?: { code: unknown; blocked: boolean } };
}

describe.each(Object.keys(runners))("%s (M1.6)", (runner) => {
  it("benign input: result unchanged, no detection", async () => {
    const out = await call(runner, BENIGN[kind(runner)] as string);
    expect(out.error).toBeUndefined();
    expect(out.rows?.length).toBeGreaterThan(0);
    expect(events).toEqual([]);
  });

  it("monitor: the exploit still runs and one detection is reported", async () => {
    const out = await call(runner, ATTACK[kind(runner)] as string);
    expect(JSON.stringify(out)).toContain("canary-");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      detector: "sql_injection",
      decision: "detected",
      sink:
        kind(runner) === "pg"
          ? "pg.Client.query"
          : expect.stringMatching(/^mysql2\.Connection\.(query|execute)$/),
      route: { method: "GET", template: "/run/:runner" },
      input: { source: "query", path: "v" },
    });
  });

  it("block: the query never runs and the error arrives in the call's convention", async () => {
    setMode(agent, "block");
    const out = await call(runner, ATTACK[kind(runner)] as string);
    expect(JSON.stringify(out)).not.toContain("canary-");
    expect(out.error).toMatchObject({ code: BLOCKED_CODE, blocked: true });
    expect(events[0]?.decision).toBe("blocked");
  });

  it("fail-open: a throwing detector lets the original query run", async () => {
    setMode(agent, "block");
    vi.spyOn(sqlDetector, "check").mockImplementation(() => {
      throw new Error("detector bug");
    });
    const before = agent.counters.internalErrors;
    const out = await call(runner, ATTACK[kind(runner)] as string);
    expect(JSON.stringify(out)).toContain("canary-");
    expect(agent.counters.internalErrors).toBeGreaterThan(before);
  });
});

describe("wrapper identity", () => {
  it("keeps name and length and marks the patched prototypes", () => {
    const query = pg.Client.prototype.query as unknown as { name: string; length: number };
    expect(isWrapped(query)).toBe(true);
    expect(query.name).toBe("query");
    const conn = mysql.Connection.prototype as unknown as { query: unknown; execute: unknown };
    expect(isWrapped(conn.query)).toBe(true);
    expect(isWrapped(conn.execute)).toBe(true);
  });

  it("does not inspect outside a request context", async () => {
    setMode(agent, "block");
    const err = await pgPool.query(pgSql(ATTACK.pg as string)).catch((e: Error) => e);
    expect(String((err as Error).message)).toContain("canary-");
  });
});
