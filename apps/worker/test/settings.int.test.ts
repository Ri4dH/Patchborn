import {
  appendEvents,
  getIncident,
  setOrgBilling,
  updateAppSettings,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import { newId } from "@patchborn/shared";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FixDeps } from "../src/fix/context.js";
import { FakeFixRunner } from "../src/fix/fake-runner.js";
import { DEFER_SEC, handleFixStart } from "../src/fix/pipeline.js";
import { handleNotify } from "../src/jobs/notify.js";
import { LogSlackSender } from "../src/notify/slack.js";
import { fakeRepo, openIncident, workerDeps } from "./fix-fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let fp = 0;
const next = () => (++fp).toString(16).padStart(32, "f");
const HOOK = "https://hooks.slack.com/services/T000/B000/xyz";
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("settings take effect in the worker (M5.5)", () => {
  it("no fix attempt without recorded consent, even when auto-fix is on", async () => {
    const id = await openIncident(t.db, A, next());
    await withSystem(t.db, (tx) =>
      tx.execute(sql`UPDATE apps SET settings = settings - 'autoFixConsent' WHERE id = ${A.appId}`),
    );
    const runner = new FakeFixRunner();
    const deps = workerDeps(t.db, new InMemoryJobQueue(), { runner, github: fakeRepo() });
    expect(
      await handleFixStart(deps, deps.fix as FixDeps, {
        orgId: A.orgId,
        incidentId: id,
        manual: true,
      }),
    ).toEqual({
      outcome: "skipped",
      reason: "no consent to code processing (auto-fix settings)",
    });
    expect(runner.fixCalls).toHaveLength(0);
  });

  it("maxConcurrentFixes: a start beyond the limit is deferred, not dropped", async () => {
    const busy = await openIncident(t.db, A, next()); // re-records consent
    await withOrg(t.db, A, async (tx) => {
      const inc = await getIncident(tx, busy);
      await appendEvents(tx, {
        orgId: A.orgId,
        streamType: "incident",
        streamId: busy,
        expectedVersion: inc.version,
        actor: "system",
        events: [
          { type: "FixAttemptStarted", payload: { fixAttemptId: newId("fix"), attemptNo: 1 } },
        ],
      });
    });
    const id = await openIncident(t.db, A, next());
    const jobs = new InMemoryJobQueue();
    const runner = new FakeFixRunner();
    const deps = workerDeps(t.db, jobs, { runner, github: fakeRepo() });
    const r = await handleFixStart(deps, deps.fix as FixDeps, {
      orgId: A.orgId,
      incidentId: id,
      manual: false,
    });
    expect(r).toEqual({ outcome: "skipped", reason: "deferred: 1 fix(es) already running" });
    expect(jobs.take(QUEUES.fixStart)).toEqual([{ orgId: A.orgId, incidentId: id, manual: false }]);
    expect(runner.fixCalls).toHaveLength(0);
    expect(DEFER_SEC).toBe(300);
    await withOrg(t.db, A, (tx) => updateAppSettings(tx, A.appId, { maxConcurrentFixes: 2 }));
    expect(
      (
        await handleFixStart(deps, deps.fix as FixDeps, {
          orgId: A.orgId,
          incidentId: id,
          manual: false,
        })
      ).outcome,
    ).not.toBe("skipped");
  });

  it("Slack: Team plan only, debounced per channel, a failing webhook does not stop email", async () => {
    const id = await openIncident(t.db, A, next());
    await withOrg(t.db, A, (tx) =>
      updateAppSettings(tx, A.appId, { notifications: { email: true, slackWebhookUrl: HOOK } }),
    );
    const slack = new LogSlackSender();
    const deps = { ...workerDeps(t.db, new InMemoryJobQueue()), slack, billingEnabled: true };
    const job = { orgId: A.orgId, incidentId: id, kind: "incident_opened" as const };

    expect(await handleNotify(deps, job)).toMatchObject({ slack: false }); // free plan
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "team" }));
    expect(await handleNotify(deps, job)).toMatchObject({ slack: true, skipped: "debounced" }); // email already sent
    expect(slack.sent).toHaveLength(1);
    expect(slack.sent[0]?.webhookUrl).toBe(HOOK);
    expect(slack.sent[0]?.text).toMatch(/^\*(Blocked|Detected): SQL injection attempt/);
    expect(slack.sent[0]?.text).toContain(`|Open the incident>`);
    expect(slack.sent[0]?.text).not.toContain("DROP"); // no payloads
    expect(await handleNotify(deps, job)).toMatchObject({ slack: false }); // debounced

    const other = await openIncident(t.db, A, next());
    const broken = {
      ...deps,
      slack: {
        send: async () => {
          throw new Error("HTTP 404");
        },
      },
    };
    expect(await handleNotify(broken, { ...job, incidentId: other })).toMatchObject({
      slack: false,
      sent: 1,
    });
  });
});
