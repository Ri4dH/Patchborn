import {
  buildMonthlyReport,
  getIncident,
  getMonthlyReport,
  listIncidents,
  setOrgBilling,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FixDeps } from "../src/fix/context.js";
import { FakeFixRunner } from "../src/fix/fake-runner.js";
import { handleFixStart } from "../src/fix/pipeline.js";
import { handleGroup } from "../src/jobs/group.js";
import { handleMonthlyReports, previousMonth } from "../src/jobs/reports.js";
import { fakeRepo, goodFix, goodVerify, openIncident, workerDeps } from "./fix-fixtures.js";
import { detection, ingest } from "./fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
const month = new Date().toISOString().slice(0, 7);
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("monthly report (M5.3)", () => {
  it("numbers match the database", async () => {
    // SQL incident with a verified fix PR; a shell incident that stays open; mixed decisions
    const sqlInc = await openIncident(t.db, A, "c".repeat(32));
    const deps = workerDeps(t.db, new InMemoryJobQueue(), {
      runner: new FakeFixRunner([goodFix()], [goodVerify()]),
      github: fakeRepo(),
    });
    expect(
      await handleFixStart(deps, deps.fix as FixDeps, {
        orgId: A.orgId,
        incidentId: sqlInc,
        manual: false,
      }),
    ).toMatchObject({ outcome: "pr_opened" });
    await ingest(t.db, A, [
      detection("c".repeat(32), { decision: "blocked" }),
      detection("d".repeat(32), { detector: "shell_injection", decision: "blocked" }),
      detection("d".repeat(32), { detector: "shell_injection", decision: "detected" }),
      detection("e".repeat(32), { detector: "path_traversal", decision: "blocked" }),
    ]);
    await handleGroup(deps, { orgId: A.orgId, environmentId: A.environmentId });

    const r = await withOrg(t.db, A, (tx) => buildMonthlyReport(tx, A.appId, month, new Date()));
    const [counts] = (
      await withSystem(t.db, (tx) =>
        tx.execute(
          sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE decision = 'blocked')::int AS blocked FROM detections WHERE org_id = ${A.orgId}`,
        ),
      )
    ).rows as { total: number; blocked: number }[];
    expect(r.attacks).toMatchObject({ total: counts?.total, blocked: counts?.blocked });
    expect(r.attacks.byDetector.shell_injection).toEqual({ total: 2, blocked: 1 });
    const incs = await withOrg(t.db, A, (tx) => listIncidents(tx, { appId: A.appId }));
    expect(r.incidents).toEqual({ opened: incs.length, resolved: 0, openAtEnd: incs.length });
    expect(r.fixes).toMatchObject({ prsOpened: 1, prsMerged: 0, meanTimeToFixHours: null });
    expect(r.openRisks.map((o) => o.status).sort()).toEqual(incs.map((i) => i.status).sort());
    expect(r.openRisks.find((o) => o.incidentId === sqlInc)).toMatchObject({
      status: "fix_proposed",
      blockedByVirtualPatch: true,
    });
    expect(r.preliminary).toBe(true);
    expect(r.coverage).toEqual([{ environment: "production", instancesReporting: 0, modes: null }]);
    expect((await withOrg(t.db, A, (tx) => getIncident(tx, sqlInc))).status).toBe("fix_proposed");
  });

  it("a month before anything happened is empty, and statuses are replayed as of the month's end", async () => {
    const past = previousMonth(new Date());
    const r = await withOrg(t.db, A, (tx) => buildMonthlyReport(tx, A.appId, past, new Date()));
    expect(r).toMatchObject({
      preliminary: false,
      attacks: { total: 0 },
      incidents: { opened: 0, openAtEnd: 0 },
      openRisks: [],
    });
  });

  it("the monthly job snapshots reports only for plans that include them", async () => {
    const deps = { ...workerDeps(t.db, new InMemoryJobQueue()), billingEnabled: true };
    expect(await handleMonthlyReports(deps, { month })).toBe(0); // free plan
    // self-hosted (billing off): every org gets reports
    expect(await handleMonthlyReports({ ...deps, billingEnabled: false }, { month })).toBe(1);
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "pro" }));
    expect(await handleMonthlyReports(deps, { month })).toBe(1);
    const stored = await withOrg(t.db, A, (tx) => getMonthlyReport(tx, A.appId, month));
    expect(stored?.attacks.total).toBeGreaterThan(0);
    expect(previousMonth(new Date("2027-01-01T06:00:00Z"))).toBe("2026-12");
  });
});
