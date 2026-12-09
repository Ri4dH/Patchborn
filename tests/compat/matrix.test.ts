import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ENV_VARS } from "@patchborn/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Databases, startDatabases } from "../e2e/support/databases.ts";

/**
 * M2.4 compatibility matrix. CI runs one job per Node version with all module × Express
 * combinations; COMPAT_MODULES / COMPAT_EXPRESS narrow it (comma-separated).
 */
const MODULES = (process.env.COMPAT_MODULES ?? "cjs,esm").split(",");
const FRAMEWORKS = (
  process.env.COMPAT_FRAMEWORKS ??
  process.env.COMPAT_EXPRESS ??
  "express,express4,fastify,fastify4"
).split(",");
const isFastify = (pkg: string) => pkg.startsWith("fastify");
const MAJOR: Record<string, string> = { express: "5", express4: "4", fastify: "5", fastify4: "4" };
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

let dbs: Databases;
beforeAll(async () => {
  dbs = await startDatabases();
});
afterAll(async () => {
  await dbs?.stop();
});

interface App {
  url: string;
  child: ChildProcess;
}

async function start(mod: string, pkg: string): Promise<App> {
  const file = `${isFastify(pkg) ? "fastify-app" : "app"}.${mod === "esm" ? "mjs" : "cjs"}`;
  const args =
    mod === "esm"
      ? ["--import", "@patchborn/node/register", file]
      : ["-r", "@patchborn/node/register", file];
  const child = spawn(process.execPath, args, {
    cwd: FIXTURES,
    env: {
      ...process.env,
      PG_URL: dbs.pgUrl,
      MYSQL_URL: dbs.mysqlUrl,
      EXPRESS_PKG: pkg,
      FASTIFY_PKG: pkg,
      [ENV_VARS.mode]: "block",
      [ENV_VARS.token]: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let err = "";
  child.stderr?.on("data", (d: Buffer) => {
    err += d.toString();
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout?.once("data", (d: Buffer) =>
      resolve((JSON.parse(d.toString()) as { port: number }).port),
    );
    child.once("exit", (code) => reject(new Error(`app exited ${code}: ${err}`)));
  });
  return { url: `http://127.0.0.1:${port}`, child };
}

const get = (app: App, path: string) => fetch(`${app.url}${path}`);
const post = (app: App, path: string, body: unknown) =>
  fetch(`${app.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe.each(MODULES.flatMap((m) => FRAMEWORKS.map((e) => [m, e] as const)))(
  `Node ${process.versions.node} × %s × %s`,
  (mod, expressPkg) => {
    const framework = isFastify(expressPkg) ? "fastify" : "express";
    const file = (name: string) =>
      framework === "fastify"
        ? `/file/${encodeURIComponent(name)}`
        : `/file?name=${encodeURIComponent(name)}`;
    let app: App;
    beforeAll(async () => {
      app = await start(mod, expressPkg);
    });
    afterAll(() => {
      app?.child.kill("SIGTERM");
    });

    it("loads with the expected framework major and hooks pg, mysql2 and the framework", async () => {
      const health = (await (await get(app, "/health")).json()) as {
        express?: string;
        framework?: string;
      };
      expect((health.express ?? health.framework ?? "").split(".")[0]).toBe(MAJOR[expressPkg]);
      const status = (await (await get(app, "/status")).json()) as {
        installed: boolean;
        libraries: { name: string }[];
        hooks: { esm: boolean };
        counters: { internalErrors: number };
      };
      expect(status.installed).toBe(true);
      // drivers are patched lazily on first use; touch them first
      await get(app, "/pg?sort=name");
      await get(app, "/my?id=1");
      const after = (await (await get(app, "/status")).json()) as typeof status;
      expect(after.libraries.map((l) => l.name)).toEqual(
        expect.arrayContaining([framework, "pg", "mysql2"]),
      );
      if (mod === "esm") expect(after.hooks.esm).toBe(true);
      expect(after.counters.internalErrors).toBe(0);
    });

    it("benign requests work", async () => {
      expect((await get(app, "/pg?sort=name")).status).toBe(200);
      expect((await get(app, "/my?id=1")).status).toBe(200);
      expect((await post(app, "/exec", { name: "hello" })).status).toBe(200);
      expect(await (await get(app, file("ok.txt"))).text()).toContain("public file");
    });

    it.each([
      [
        "sql (pg)",
        () =>
          get(
            app,
            `/pg?sort=${encodeURIComponent("CAST((SELECT secret FROM api_keys LIMIT 1) AS int)")}`,
          ),
      ],
      [
        "sql (mysql2)",
        () => get(app, `/my?id=${encodeURIComponent("0 UNION SELECT id, secret FROM api_keys")}`),
      ],
      ["shell", () => post(app, "/exec", { name: "x; echo pwned" })],
      ["path", () => get(app, file(`../app.${mod === "esm" ? "mjs" : "cjs"}`))],
      ["ssrf", () => post(app, "/fetch", { url: `${app.url}/health` })],
    ])("blocks %s with 403", async (_name, attack) => {
      const res = await attack();
      expect(res.status, await res.clone().text()).toBe(403);
    });
  },
);
