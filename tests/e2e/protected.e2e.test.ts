import { ENV_VARS } from "@patchborn/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exploits, safeRequests } from "./exploits/catalog.ts";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Databases, startDatabases } from "./support/databases.ts";
import { detectionLines } from "./support/detections.ts";

/** Exploits the SDK protects against so far (grows with each detector milestone). */
const PROTECTED = new Map([
  ["sqli-orderby-pg", "sql_injection"],
  ["sqli-where-mysql", "sql_injection"],
  ["shell-exec-convert", "shell_injection"],
  ["path-traversal-files", "path_traversal"],
  ["ssrf-preview-metadata", "ssrf"],
]);
const covered = exploits.filter((e) => PROTECTED.has(e.name));
const SDK = ["--import", "@patchborn/node/register"];

let dbs: Databases;
beforeAll(async () => {
  dbs = await startDatabases();
});
afterAll(async () => {
  await dbs?.stop();
});

function env(mode: string): Record<string, string> {
  return { EXAMPLE_PG_URL: dbs.pgUrl, EXAMPLE_MYSQL_URL: dbs.mysqlUrl, [ENV_VARS.mode]: mode };
}

/** M1.8 / M2.x AC: protected routes detected in monitor mode. */
describe("SDK in monitor mode (local-only)", () => {
  let app: RunningApp;
  beforeAll(async () => {
    app = await startApp({ env: env("monitor"), nodeArgs: SDK });
    for (const s of safeRequests) await fetch(`${app.baseUrl}${s.path}`);
  });
  afterAll(async () => {
    await app?.stop();
  });

  it.each(covered.map((e) => [e.name, e] as const))(
    "%s still succeeds and is reported",
    async (_n, exploit) => {
      const r = await exploit.run(app);
      expect(r.succeeded, r.evidence).toBe(true);
      await new Promise((res) => setTimeout(res, 100));
      const lines = detectionLines(app.output());
      expect(lines.some((l) => l.decision === "detected" && l.detector === "sql_injection")).toBe(
        true,
      );
    },
  );

  it("points the app frame at the TypeScript route source (M1.7)", () => {
    const users = detectionLines(app.output()).find((l) => l.route?.path === "/users");
    expect(users?.appFrame).toMatchObject({
      file: "src/routes/users.ts",
      function: "getUsers",
      line: 7,
    });
    expect(users?.route).toMatchObject({ method: "GET", template: "/users" });
    expect(users?.sink).toBe("pg.Client.query");
  });

  it("never reports the safe routes", () => {
    const lines = detectionLines(app.output());
    expect(lines.filter((l) => l.route?.path === "/search")).toEqual([]);
    expect(lines.filter((l) => l.input?.snippet === "name")).toEqual([]);
  });
});

/** M1.8 AC + milestone demo: SQLi routes blocked with 403 in block mode. */
describe("SDK in block mode", () => {
  let app: RunningApp;
  beforeAll(async () => {
    app = await startApp({ env: env("block"), nodeArgs: SDK });
  });
  afterAll(async () => {
    await app?.stop();
  });

  it.each(covered.map((e) => [e.name, e] as const))(
    "%s fails with 403 and a clear log line",
    async (_n, exploit) => {
      const r = await exploit.run(app);
      expect(r.succeeded, r.evidence).toBe(false);
      expect(r.status).toBe(403);
      await new Promise((res) => setTimeout(res, 100));
      expect(detectionLines(app.output()).some((l) => l.decision === "blocked")).toBe(true);
    },
  );

  it.each(safeRequests.map((s) => [s.name, s] as const))(
    "safe request %s still works",
    async (_n, s) => {
      const res = await fetch(`${app.baseUrl}${s.path}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(s.expect);
    },
  );
});
