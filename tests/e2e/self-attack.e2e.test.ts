import {
  createApp,
  createSdkToken,
  listIncidents,
  setOrgBilling,
  setSelfAttack,
  upsertRoutes,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { ENV_VARS } from "@patchborn/shared";
import {
  drainInMemory,
  handleSelfAttack,
  LogEmailSender,
  type WorkerDeps,
} from "@patchborn/worker";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Cloud, E2E_PROBE_KEY_SECRET, startCloud } from "./support/cloud.ts";
import { type Databases, startDatabases } from "./support/databases.ts";

/**
 * M6.2 / docs/08: self-attack against a real staging app running the SDK. Ownership is
 * proven through the SDK before any attack traffic; findings are tagged with the run and
 * become `self_attack` incidents; a target without the SDK is never attacked.
 */
let dbs: Databases;
let cloud: Cloud;
let staging: { appId: string; environmentId: string; token: string };
let app: RunningApp;
let bare: RunningApp;

beforeAll(async () => {
  [dbs, cloud] = await Promise.all([startDatabases(), startCloud()]);
  const scope = { orgId: cloud.tenant.orgId, userId: cloud.tenant.userId };
  staging = await withOrg(cloud.db, scope, async (tx) => {
    await setOrgBilling(tx, cloud.tenant.orgId, { plan: "pro" });
    const { app: a, environments } = await createApp(tx, {
      orgId: cloud.tenant.orgId,
      name: "shop",
      environments: ["staging"],
    });
    const environmentId = (environments[0] as { id: string }).id;
    const { token } = await createSdkToken(tx, {
      orgId: cloud.tenant.orgId,
      environmentId,
      kind: "test",
    });
    return { appId: a.id, environmentId, token };
  });
  const dbEnv = { EXAMPLE_PG_URL: dbs.pgUrl, EXAMPLE_MYSQL_URL: dbs.mysqlUrl };
  // a staging app with the SDK in block mode: probe traffic must still be observed, not blocked
  app = await startApp({
    env: {
      ...dbEnv,
      [ENV_VARS.token]: staging.token,
      [ENV_VARS.endpoint]: cloud.url,
      [ENV_VARS.configPublicKey]: cloud.publicKey,
      [ENV_VARS.mode]: "block",
    },
    nodeArgs: ["--import", "@patchborn/node/register"],
  });
  bare = await startApp({ env: dbEnv });
  await withOrg(cloud.db, scope, async (tx) => {
    await setSelfAttack(
      tx,
      staging.environmentId,
      {
        enabled: true,
        allowMutatingMethods: true,
        acknowledgedBy: cloud.tenant.userId,
        acknowledgedAt: new Date().toISOString(),
      },
      app.baseUrl,
    );
    // the route map the SDK would have discovered from real traffic
    await upsertRoutes(tx, {
      orgId: cloud.tenant.orgId,
      environmentId: staging.environmentId,
      routes: [
        "GET /users",
        "GET /products",
        "GET /files",
        "GET /search",
        "POST /convert",
        "POST /preview",
      ].map((r) => {
        const [method, template] = r.split(" ") as [string, string];
        return { method: method as "GET", template, paramNames: [], hits: 1 };
      }),
    });
  });
}, 240_000);
afterAll(async () => {
  await app?.stop();
  await bare?.stop();
  await Promise.allSettled([dbs?.stop(), cloud?.stop()]);
});

const deps = (handshakeTimeoutMs = 75_000): WorkerDeps => ({
  db: cloud.db,
  jobs: cloud.jobs,
  now: () => new Date(),
  log: { info: () => {}, warn: () => {} },
  email: new LogEmailSender(),
  dashboardOrigin: "http://127.0.0.1",
  selfAttack: {
    probeKeySecret: E2E_PROBE_KEY_SECRET,
    allowInternalTargets: true,
    handshakeTimeoutMs,
    pollMs: 250,
    intervalMs: 0,
    settleMs: 12_000,
  },
});
const job = { orgId: "", environmentId: "", trigger: "manual" as const };

describe("self-attack on staging (M6.2)", () => {
  it("proves ownership, attacks, and turns findings into self_attack incidents", async () => {
    const r = await handleSelfAttack(deps(), {
      ...job,
      orgId: cloud.tenant.orgId,
      environmentId: staging.environmentId,
    });
    expect(r).toMatchObject({ outcome: "completed" });
    const run = await withSystem(cloud.db, (tx) =>
      tx.execute(
        sql`SELECT status, verified_at, report FROM self_attack_runs WHERE environment_id = ${staging.environmentId}`,
      ),
    );
    const row = run.rows[0] as {
      status: string;
      verified_at: Date | null;
      report: { findings: Record<string, number>; routesCovered: number; requestsSent: number };
    };
    expect(row.status).toBe("completed");
    expect(row.verified_at).not.toBeNull();
    expect(row.report.requestsSent).toBeLessThanOrEqual(5000);
    expect(Object.keys(row.report.findings)).toEqual(
      expect.arrayContaining(["sql_injection", "shell_injection", "path_traversal", "ssrf"]),
    );
    // findings never blocked the staging app (probe traffic is observed) and are tagged
    const det = await withSystem(cloud.db, (tx) =>
      tx.execute(
        sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE decision = 'blocked')::int AS blocked FROM detections WHERE probe_run_id IS NOT NULL`,
      ),
    );
    expect(det.rows[0]).toMatchObject({ blocked: 0 });
    await drainInMemory(deps(), cloud.jobs);
    const incidents = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
      listIncidents(tx, { appId: staging.appId }),
    );
    expect(incidents.length).toBeGreaterThan(0);
    expect(incidents.every((i) => i.origin === "self_attack")).toBe(true);
  }, 180_000);

  it("never attacks a target that does not run the SDK with this environment's token", async () => {
    await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
      setSelfAttack(
        tx,
        staging.environmentId,
        {
          enabled: true,
          allowMutatingMethods: false,
          acknowledgedBy: cloud.tenant.userId,
          acknowledgedAt: new Date().toISOString(),
        },
        bare.baseUrl,
      ),
    );
    const r = await handleSelfAttack(deps(3000), {
      ...job,
      orgId: cloud.tenant.orgId,
      environmentId: staging.environmentId,
      trigger: "manual",
    });
    expect(r).toMatchObject({ outcome: "ownership_unverified", runId: expect.any(String) });
    expect((r as { requestsSent: number }).requestsSent).toBeLessThanOrEqual(1); // handshake probes only, no attacks
  }, 60_000);
});
