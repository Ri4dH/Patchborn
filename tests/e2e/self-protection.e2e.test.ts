import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { listIncidents, withOrg } from "@patchborn/db";
import { BRAND, ENV_VARS } from "@patchborn/shared";
import { drainInMemory, handleGroup, LogEmailSender } from "@patchborn/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exploits } from "./exploits/catalog.ts";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Cloud, eventually, startCloud } from "./support/cloud.ts";
import { type Databases, startDatabases } from "./support/databases.ts";

/**
 * M5.6 / docs/09: Patchborn's own API runs the Patchborn SDK in block mode. The real API
 * process (dist/server.js) is started exactly like production (Dockerfile CMD) and receives
 * every exploit's detections from a protected app: hostile payloads in its input must not
 * trip its own SDK (no false positives), and they must be stored.
 */
const API_DIST = new URL("../../apps/api/dist/server.js", import.meta.url).pathname;
let dbs: Databases;
let cloud: Cloud;
let api: ChildProcess;
let apiUrl: string;
let apiLog = "";
let app: RunningApp;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  [dbs, cloud] = await Promise.all([startDatabases(), startCloud()]);
  const port = await freePort();
  apiUrl = `http://127.0.0.1:${port}`;
  api = spawn(
    process.execPath,
    ["--import", "@patchborn/node/register", "--enable-source-maps", API_DIST],
    {
      cwd: new URL("../../apps/api/", import.meta.url).pathname,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: String(port),
        DATABASE_URL: cloud.dbUrl,
        CONFIG_SIGNING_KEY: cloud.signingKeyPem,
        IP_SALT_SECRET: "self-protection-e2e-salt-0000000000",
        BETTER_AUTH_SECRET: "self-protection-e2e-auth-secret-000000",
        [ENV_VARS.mode]: "block",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  api.stdout?.on("data", (b: Buffer) => (apiLog += b.toString()));
  api.stderr?.on("data", (b: Buffer) => (apiLog += b.toString()));
  await eventually(async () => (await fetch(`${apiUrl}/healthz`).catch(() => null))?.ok, 60_000);
  app = await startApp({
    env: {
      EXAMPLE_PG_URL: dbs.pgUrl,
      EXAMPLE_MYSQL_URL: dbs.mysqlUrl,
      [ENV_VARS.token]: cloud.tenant.token,
      [ENV_VARS.endpoint]: apiUrl,
      [ENV_VARS.configPublicKey]: cloud.publicKey,
      [ENV_VARS.mode]: "monitor",
    },
    nodeArgs: ["--import", "@patchborn/node/register"],
  });
}, 240_000);
afterAll(async () => {
  await app?.stop();
  api?.kill("SIGTERM");
  await Promise.allSettled([dbs?.stop(), cloud?.stop()]);
});

describe("the API protects itself (M5.6)", () => {
  it("runs its own SDK with every detector blocking", async () => {
    expect(await (await fetch(`${apiUrl}/healthz`)).json()).toEqual({
      ok: true,
      selfProtected: true,
    });
  });

  it("ingests every exploit's hostile payloads without blocking itself", async () => {
    for (const e of exploits) await e.run(app);
    const deps = {
      db: cloud.db,
      jobs: cloud.jobs,
      now: () => new Date(),
      log: { info: () => {}, warn: () => {} },
      email: new LogEmailSender(),
      dashboardOrigin: "http://127.0.0.1",
    };
    // the second API enqueues into its own pg-boss; group directly from the stored detections
    const incidents = await eventually(
      async () => {
        await handleGroup(deps, {
          orgId: cloud.tenant.orgId,
          environmentId: cloud.tenant.environmentId,
        });
        await drainInMemory(deps, cloud.jobs);
        const list = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
          listIncidents(tx, { appId: cloud.tenant.appId }),
        );
        return list.length >= 5 ? list : null;
      },
      60_000,
      1000,
    );
    expect(new Set(incidents.map((i) => i.detector))).toEqual(
      new Set(["sql_injection", "shell_injection", "path_traversal", "ssrf"]),
    );
    // nothing in the API process was detected or blocked by its own SDK
    expect(apiLog).not.toMatch(new RegExp(`"${BRAND.name.toLowerCase()}":"(blocked|detected)"`));
    expect(apiLog).not.toMatch(/\b5\d\d\b.*\/v1\/sdk/);
  }, 120_000);
});
