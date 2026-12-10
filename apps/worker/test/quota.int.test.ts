import { setOrgBilling, withOrg } from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FixDeps } from "../src/fix/context.js";
import { FakeFixRunner } from "../src/fix/fake-runner.js";
import { handleFixStart } from "../src/fix/pipeline.js";
import { DbFixQuota } from "../src/fix/quota.js";
import { fakeRepo, goodFix, goodVerify, openIncident, workerDeps } from "./fix-fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let fp = 0;
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

/** Opens an incident and runs one successful fix (PR opened) under the plan quota. */
async function fixOnce(now: () => Date) {
  const incidentId = await openIncident(t.db, A, (++fp).toString(16).padStart(32, "b"));
  const deps = workerDeps(t.db, new InMemoryJobQueue(), {
    runner: new FakeFixRunner([goodFix()], [goodVerify()]),
    github: fakeRepo(),
  });
  (deps.fix as FixDeps).quota = new DbFixQuota(t.db, now);
  return handleFixStart(deps, deps.fix as FixDeps, { orgId: A.orgId, incidentId, manual: false });
}

describe("fix PR quota by plan (M5.2)", () => {
  it("Free: one fix PR per month, then quota_exceeded → needs_human with an upgrade hint", async () => {
    const now = () => new Date();
    expect(await fixOnce(now)).toMatchObject({ outcome: "pr_opened" });
    expect(await fixOnce(now)).toMatchObject({
      outcome: "failed",
      reason: "quota_exceeded",
      detail: expect.stringMatching(/Free plan includes 1 fix PR per month.*upgrade/),
    });
  });

  it("a new billing period resets the count", async () => {
    const nextMonth = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 2),
    );
    expect(await new DbFixQuota(t.db, () => nextMonth).check(A.orgId, A.appId)).toBeNull();
  });

  it("Pro: 20 per app per subscription period", async () => {
    await withOrg(t.db, A, (tx) =>
      setOrgBilling(tx, A.orgId, {
        plan: "pro",
        currentPeriodStart: new Date(Date.now() - 86_400_000),
      }),
    );
    const q = new DbFixQuota(t.db, () => new Date());
    expect(await q.check(A.orgId, A.appId)).toBeNull(); // 1 of 20 used
    expect(await q.check(A.orgId, "app_other")).toBeNull();
    await withOrg(t.db, A, (tx) =>
      setOrgBilling(tx, A.orgId, {
        plan: "team",
        currentPeriodStart: new Date(Date.now() + 86_400_000),
      }),
    );
    // a period start in the future is ignored (calendar month), Team pools 100
    expect(await q.check(A.orgId, A.appId)).toBeNull();
  });

  it("self-hosted (billing off): no fix PR quota (ADR-0033)", async () => {
    expect(await new DbFixQuota(t.db, () => new Date(), false).check(A.orgId, A.appId)).toBeNull();
  });
});
