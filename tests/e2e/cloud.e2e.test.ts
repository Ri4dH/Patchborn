import {
  listActiveVirtualPatches,
  listIncidents,
  listInstances,
  listUngroupedDetections,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { ENV_VARS } from "@patchborn/shared";
import { drainInMemory, LogEmailSender } from "@patchborn/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exploits, safeRequests } from "./exploits/catalog.ts";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Cloud, eventually, startCloud } from "./support/cloud.ts";
import { type Databases, startDatabases } from "./support/databases.ts";

const SDK = ["--import", "@patchborn/node/register"];
let dbs: Databases;
let cloud: Cloud;

beforeAll(async () => {
  [dbs, cloud] = await Promise.all([startDatabases(), startCloud()]);
});
afterAll(async () => {
  await Promise.allSettled([dbs?.stop(), cloud?.stop()]);
});

const appEnv = (endpoint: string, mode = "monitor") => ({
  EXAMPLE_PG_URL: dbs.pgUrl,
  EXAMPLE_MYSQL_URL: dbs.mysqlUrl,
  [ENV_VARS.token]: cloud.tenant.token,
  [ENV_VARS.endpoint]: endpoint,
  [ENV_VARS.configPublicKey]: cloud.publicKey,
  [ENV_VARS.mode]: mode,
  [ENV_VARS.gitSha]: "abc1234",
});

/** M3.2 / M3.3 AC: the SDK in the example app shows up in the cloud DB with its detections. */
describe("example app connected to the cloud", () => {
  let app: RunningApp;
  beforeAll(async () => {
    app = await startApp({ env: appEnv(cloud.url), nodeArgs: SDK });
  });
  afterAll(async () => {
    await app?.stop();
  });

  it("registers its instance via heartbeat", async () => {
    const inst = await eventually(
      async () =>
        (
          await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
            listInstances(tx, [cloud.tenant.environmentId]),
          )
        )[0],
      10_000,
    );
    expect(inst).toMatchObject({
      gitSha: "abc1234",
      nodeVersion: process.version,
      configVersion: null,
    });
  });

  it("reports detections to the cloud (stored re-redacted, with route and app frame)", async () => {
    const sqli = exploits.find((e) => e.name === "sqli-orderby-pg");
    expect((await sqli?.run(app))?.succeeded).toBe(true); // monitor mode
    const rows = await eventually(async () => {
      const r = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
        listUngroupedDetections(tx, cloud.tenant.environmentId),
      );
      return r.length > 0 ? r : null;
    }, 20_000);
    expect(rows[0]).toMatchObject({
      detector: "sql_injection",
      sink: "pg.Client.query",
      decision: "detected",
      gitSha: "abc1234",
    });
    expect(rows[0]?.appFrame).toMatchObject({ file: "src/routes/users.ts", function: "getUsers" });
    expect(cloud.jobs.jobs.some((j) => j.queue === "detections.group")).toBe(true);
  });

  it("applies the signed cloud config (instance reports the config version)", async () => {
    const inst = await eventually(
      async () => {
        const [i] = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
          listInstances(tx, [cloud.tenant.environmentId]),
        );
        return i?.configVersion === 1 ? i : null;
      },
      75_000,
      1000,
    );
    expect(inst.configVersion).toBe(1);
  }, 90_000);
});

/** M3.3 AC: cloud down → app unaffected. */
describe("cloud unreachable", () => {
  let app: RunningApp;
  beforeAll(async () => {
    app = await startApp({ env: appEnv("http://127.0.0.1:9", "block"), nodeArgs: SDK });
  });
  afterAll(async () => {
    await app?.stop();
  });

  it("serves safe requests normally and still blocks locally", async () => {
    for (const s of safeRequests) {
      const t0 = Date.now();
      const res = await fetch(`${app.baseUrl}${s.path}`);
      expect(res.status).toBe(200);
      expect(Date.now() - t0).toBeLessThan(1000);
    }
    const r = await exploits.find((e) => e.name === "sqli-orderby-pg")?.run(app);
    expect(r?.status).toBe(403);
    expect(app.output()).not.toMatch(/Unhandled|TypeError/);
  });
});

/** M3.4 AC: a new attack becomes an incident + virtual patch and is blocked within ≤ 70 s. */
describe("auto-shield end to end", () => {
  let app: RunningApp;
  let worker: NodeJS.Timeout;
  beforeAll(async () => {
    const deps = {
      db: cloud.db,
      jobs: cloud.jobs,
      now: () => new Date(),
      log: { info: () => {}, warn: () => {} },
      email: new LogEmailSender(),
      dashboardOrigin: "http://localhost:3000",
    };
    worker = setInterval(() => void drainInMemory(deps, cloud.jobs).catch(() => {}), 500);
    app = await startApp({
      env: { ...appEnv(cloud.url, ""), [ENV_VARS.gitSha]: "def5678" },
      nodeArgs: SDK,
    });
  });
  afterAll(async () => {
    clearInterval(worker);
    await app?.stop();
  });

  it("new attack → incident + virtual patch → the SDK blocks it in ≤ 70 s", async () => {
    const shell = exploits.find((e) => e.name === "shell-exec-convert");
    const t0 = Date.now();
    expect((await shell?.run(app))?.succeeded).toBe(true); // monitor: first attack goes through
    const incident = await eventually(async () => {
      const list = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
        listIncidents(tx, { appId: cloud.tenant.appId }),
      );
      return list.find((i) => i.detector === "shell_injection") ?? null;
    }, 20_000);
    expect(incident.status).toBe("open");
    const vps = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
      listActiveVirtualPatches(tx, cloud.tenant.environmentId),
    );
    expect(vps.map((v) => v.fingerprint)).toContain(incident.fingerprint);
    const blockedAt = await eventually(
      async () => {
        const r = await shell?.run(app);
        return r && r.status === 403 ? Date.now() : null;
      },
      75_000,
      1000,
    );
    const seconds = (blockedAt - t0) / 1000;
    expect(seconds).toBeLessThanOrEqual(70);
    console.log(`auto-shield: attack → blocked in ${seconds.toFixed(1)} s`);
  }, 90_000);
});

/** M3.8 AC: the global kill switch turns SDKs off within 60 s. */
describe("global kill switch", () => {
  let app: RunningApp;
  beforeAll(async () => {
    app = await startApp({ env: appEnv(cloud.url, ""), nodeArgs: SDK });
  });
  afterAll(async () => {
    await withSystem(cloud.db, (tx) => system.setGlobalKillSwitch(tx, false, "user:e2e"));
    await app?.stop();
  });

  it("an SDK that blocks stops blocking within 60 s of the switch", async () => {
    const sqli = exploits.find((e) => e.name === "sqli-orderby-pg");
    // the earlier auto-shield run left a virtual patch for this route: wait until it applies
    await eventually(async () => (await sqli?.run(app))?.status === 403, 75_000, 1000);
    await withSystem(cloud.db, (tx) => system.setGlobalKillSwitch(tx, true, "user:e2e"));
    const t0 = Date.now();
    await eventually(async () => (await sqli?.run(app))?.succeeded === true, 70_000, 500);
    expect((Date.now() - t0) / 1000).toBeLessThanOrEqual(61);
  }, 160_000);
});
