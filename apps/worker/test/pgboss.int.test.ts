import { listIncidents, withOrg } from "@patchborn/db";
import { PgBossJobQueue, QUEUES } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../src/deps.js";
import { runJob } from "../src/handlers.js";
import { LogEmailSender } from "../src/notify/email.js";
import { detection, ingest } from "./fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let q: PgBossJobQueue;

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  q = await PgBossJobQueue.start(t.url);
}, 180_000);
afterAll(async () => {
  await q?.stop();
  await t?.stop();
});

describe("pg-boss wiring", () => {
  it("a sent group job is consumed and produces an incident", async () => {
    const deps: WorkerDeps = {
      db: t.db,
      jobs: q,
      now: () => new Date(),
      log: { info: () => {}, warn: () => {} },
      email: new LogEmailSender(),
      dashboardOrigin: "http://localhost:3000",
    };
    await q.boss.work(QUEUES.group, { pollingIntervalSeconds: 0.5 }, async (jobs) => {
      for (const j of jobs) await runJob(deps, QUEUES.group, j.data);
    });
    await ingest(t.db, A, [detection("55555555555555555555555555555555")]);
    await q.send(
      QUEUES.group,
      { orgId: A.orgId, environmentId: A.environmentId },
      { singletonKey: A.environmentId },
    );
    const deadline = Date.now() + 20_000;
    let n = 0;
    while (Date.now() < deadline && n === 0) {
      n = (await withOrg(t.db, A, (tx) => listIncidents(tx, { appId: A.appId }))).length;
      if (n === 0) await new Promise((r) => setTimeout(r, 250));
    }
    expect(n).toBe(1);
  });

  it("rejects invalid payloads at the boundary", async () => {
    const deps: WorkerDeps = {
      db: t.db,
      jobs: q,
      now: () => new Date(),
      log: { info: () => {}, warn: () => {} },
      email: new LogEmailSender(),
      dashboardOrigin: "http://localhost:3000",
    };
    await expect(runJob(deps, QUEUES.group, { orgId: 1 })).rejects.toThrow();
  });
});
