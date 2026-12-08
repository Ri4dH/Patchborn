import { getIncident, incidentTimeline, listFixAttempts, withOrg } from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeFixRunner } from "../src/fix/fake-runner.js";
import { handleFixStart } from "../src/fix/pipeline.js";
import {
  CONFIG,
  fakeRepo,
  goodFix,
  goodVerify,
  openIncident,
  SHA,
  workerDeps,
} from "./fix-fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("fix pipeline happy path (M4.7)", () => {
  it("runs fixer → validation → verifier → PR and records every step", async () => {
    const incidentId = await openIncident(t.db, A, "77777777777777777777777777777777");
    const gh = fakeRepo();
    const runner = new FakeFixRunner(
      [goodFix({ listCostUsd: 2.5 })],
      [goodVerify({ listCostUsd: 0.4 })],
    );
    const jobs = new InMemoryJobQueue();
    const deps = workerDeps(t.db, jobs, { runner, github: gh });
    const r = await handleFixStart(deps, deps.fix as never, {
      orgId: A.orgId,
      incidentId,
      manual: false,
    });
    expect(r).toEqual({
      outcome: "pr_opened",
      prUrl: "https://github.com/acme/shop/pull/1",
      attemptNo: 1,
    });

    // the agent only ever got a read-only token for this one repository
    expect(gh.tokens).toEqual([
      { installationId: 42, repositories: ["shop"], permissions: { contents: "read" } },
    ]);
    const fixCall = runner.fixCalls[0];
    expect(fixCall?.budgetUsd).toBe(CONFIG.FIX_BUDGET_USD);
    expect(fixCall?.input.repo).toMatchObject({
      fullName: "acme/shop",
      sha: SHA,
      mountPath: "/workspace/shop",
    });
    expect(fixCall?.input.files.incidentJson).toContain("<<<UNTRUSTED_ATTACKER_DATA");
    expect(runner.verifyCalls[0]?.input.verifySh).toContain(
      "pnpm exec vitest run 'test/users.replay.test.ts'",
    );

    const inc = await withOrg(t.db, A, (tx) => getIncident(tx, incidentId));
    expect(inc).toMatchObject({
      status: "fix_proposed",
      prNumber: 1,
      prUrl: "https://github.com/acme/shop/pull/1",
    });
    const [attempt] = await withOrg(t.db, A, (tx) => listFixAttempts(tx, incidentId));
    expect(attempt).toMatchObject({ status: "pr_opened", attemptNo: 1, prNumber: 1 });
    expect(Number(attempt?.costUsd)).toBeCloseTo(2.9);
    const types = (await withOrg(t.db, A, (tx) => incidentTimeline(tx, incidentId))).map(
      (e) => e.type,
    );
    expect(types).toEqual(
      expect.arrayContaining([
        "FixAttemptStarted",
        "FixSessionCreated",
        "FixCostRecorded",
        "FixPatchProduced",
        "FixVerified",
        "PullRequestOpened",
      ]),
    );
    expect(jobs.take(QUEUES.notify)).toEqual([
      { orgId: A.orgId, incidentId, kind: "fix_proposed" },
    ]);
    expect(gh.pulls[0]?.title).toBe(
      "fix(security): allowlist for identifiers in getUsers (SQL injection) [Patchborn]",
    );
  });

  it("skips ineligible incidents without starting an agent", async () => {
    const runner = new FakeFixRunner();
    const deps = workerDeps(t.db, new InMemoryJobQueue(), { runner, github: fakeRepo() });
    const incidentId = await openIncident(t.db, A, "88888888888888888888888888888888");
    await withOrg(t.db, A, async (tx) => {
      const { updateAppSettings } = await import("@patchborn/db");
      await updateAppSettings(tx, A.appId, { autoFix: false });
    });
    expect(
      await handleFixStart(deps, deps.fix as never, { orgId: A.orgId, incidentId, manual: false }),
    ).toEqual({ outcome: "skipped", reason: "auto-fix is off" });
    expect(runner.fixCalls).toHaveLength(0);
  });
});
