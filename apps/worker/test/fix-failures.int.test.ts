import { appendEvents, fixSuggestion, getIncident, listFixAttempts, withOrg } from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FixDeps } from "../src/fix/context.js";
import { FakeFixRunner } from "../src/fix/fake-runner.js";
import { handleFixStart } from "../src/fix/pipeline.js";
import type { FixRunner, FixRunResult } from "../src/fix/runner.js";
import {
  FIXED,
  fakeRepo,
  goodFix,
  goodVerify,
  openIncident,
  PASSING_VERIFY,
  PATCH,
  REPORT,
  SRC,
  VULN,
  workerDeps,
} from "./fix-fixtures.js";
import { gitDiff } from "./git-helpers.js";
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

/** A fresh open incident and a runner scripted with `fix`/`verify` results. */
async function scenario(
  fix: ConstructorParameters<typeof FakeFixRunner>[0],
  verify: ConstructorParameters<typeof FakeFixRunner>[1] = [],
) {
  const incidentId = await openIncident(t.db, A, (++fp).toString(16).padStart(32, "a"));
  const runner = new FakeFixRunner(fix, verify);
  const jobs = new InMemoryJobQueue();
  const deps = workerDeps(t.db, jobs, { runner, github: fakeRepo() });
  const start = (manual = false) =>
    handleFixStart(deps, deps.fix as FixDeps, { orgId: A.orgId, incidentId, manual });
  const incident = () => withOrg(t.db, A, (tx) => getIncident(tx, incidentId));
  const attempts = () => withOrg(t.db, A, (tx) => listFixAttempts(tx, incidentId));
  return { incidentId, runner, jobs, deps, start, incident, attempts };
}

const verifyFails = { files: { ...PASSING_VERIFY, "before.code": "0" } };

describe("fix failures, retries and needs_human (M4.10)", () => {
  it("rejected patch → one automatic retry carrying the reason → second failure → needs_human with a suggestion", async () => {
    const s = await scenario(
      [goodFix({ patch: gitDiff({ [SRC]: VULN }, { [SRC]: FIXED }) }), goodFix()],
      [verifyFails],
    );
    const first = await s.start();
    expect(first).toMatchObject({
      outcome: "failed",
      reason: "patch_rejected",
      retrying: true,
      attemptNo: 1,
    });
    expect(s.jobs.take(QUEUES.fixStart)).toEqual([
      { orgId: A.orgId, incidentId: s.incidentId, manual: false },
    ]);
    expect((await s.incident()).status).toBe("open");

    const second = await s.start();
    expect(second).toMatchObject({
      outcome: "failed",
      reason: "verification_failed",
      retrying: false,
      attemptNo: 2,
    });
    expect(s.runner.fixCalls[1]?.input.outcome.description).toMatch(
      /Previous attempt was rejected because: patch_rejected: test_present/,
    );
    const inc = await s.incident();
    expect(inc.status).toBe("needs_human");
    expect(inc.needsHumanReason).toMatch(/did not pass verification/);
    expect(s.jobs.take(QUEUES.notify)).toEqual([
      { orgId: A.orgId, incidentId: s.incidentId, kind: "needs_human" },
    ]);
    expect((await s.attempts()).map((a) => [a.attemptNo, a.status, a.failureReason])).toEqual([
      [1, "failed", "patch_rejected"],
      [2, "failed", "verification_failed"],
    ]);
    // the verified-stage patch beats the rejected one; the latest analysis is shown
    const sug = await withOrg(t.db, A, (tx) => fixSuggestion(tx, s.incidentId));
    expect(sug.patch).toMatchObject({ attemptNo: 2, stage: "validated", patch: PATCH });
    expect(sug.analysis?.report).toMatchObject({ rootCause: REPORT.rootCause });
  });

  it("refusal → no retry, needs_human immediately", async () => {
    const s = await scenario([
      goodFix({ status: "refused", detail: "stop_reason refusal", patch: null, report: null }),
    ]);
    expect(await s.start()).toMatchObject({ reason: "agent_refused", retrying: false });
    expect(s.jobs.take(QUEUES.fixStart)).toEqual([]);
    expect((await s.incident()).status).toBe("needs_human");
    expect(s.runner.verifyCalls).toHaveLength(0);
  });

  it("budget reached → budget_exceeded, retried once, then needs_human", async () => {
    const s = await scenario([
      goodFix({ status: "budget_exceeded", detail: "budget reached", patch: null }),
      goodFix({ status: "budget_exceeded", detail: "budget reached", patch: null }),
    ]);
    expect(await s.start()).toMatchObject({ reason: "budget_exceeded", retrying: true });
    expect(await s.start()).toMatchObject({ reason: "budget_exceeded", retrying: false });
    expect((await s.incident()).needsHumanReason).toMatch(/cost budget/);
  });

  it("agent crash (runner throws) → agent_error and a retry; verifier error → agent_error", async () => {
    const s = await scenario(
      [new Error("session terminated"), goodFix()],
      [{ status: "error", files: {}, detail: "container failed" }],
    );
    expect(await s.start()).toMatchObject({
      reason: "agent_error",
      detail: "session terminated",
      retrying: true,
    });
    expect(await s.start()).toMatchObject({
      reason: "agent_error",
      detail: expect.stringMatching(/verifier: container failed/),
      retrying: false,
    });
  });

  it("cannot_fix report → no retry; the agent's analysis is kept for the human", async () => {
    const report = {
      ...REPORT,
      status: "cannot_fix",
      summary: "The query builder is generated code; fix the generator.",
    };
    const s = await scenario([goodFix({ report: JSON.stringify(report), patch: null })]);
    expect(await s.start()).toMatchObject({ reason: "cannot_fix", retrying: false });
    const sug = await withOrg(t.db, A, (tx) => fixSuggestion(tx, s.incidentId));
    expect(sug).toMatchObject({ analysis: { report: { summary: report.summary } }, patch: null });
  });

  it("invalid report.json → patch_rejected (report_schema)", async () => {
    const s = await scenario([goodFix({ report: "{not json" })]);
    expect(await s.start()).toMatchObject({
      reason: "patch_rejected",
      detail: expect.stringMatching(/^report_schema/),
    });
  });

  it("quota exhausted → no agent session, needs_human with an upgrade hint", async () => {
    const s = await scenario([]);
    (s.deps.fix as FixDeps).quota = {
      check: async () => "Pro includes 20 fix PRs per app per month",
    };
    expect(await s.start()).toMatchObject({ reason: "quota_exceeded", retrying: false });
    expect(s.runner.fixCalls).toHaveLength(0);
    expect((await s.incident()).needsHumanReason).toMatch(/upgrade/);
  });

  it("session timeout aborts the agent → agent_error", async () => {
    const s = await scenario([]);
    const hanging: FixRunner = {
      runFix: (_i, o) =>
        new Promise<FixRunResult>((resolve) =>
          o.signal.addEventListener("abort", () =>
            resolve({
              sessionId: "sesn_slow",
              agentVersion: 1,
              status: "interrupted",
              outcomeResult: null,
              patch: null,
              report: null,
              listCostUsd: 0.3,
              detail: "interrupted after timeout",
            }),
          ),
        ),
      runVerification: async () => ({
        sessionId: "x",
        status: "completed",
        files: {},
        listCostUsd: 0,
        detail: "",
      }),
      deleteSession: async () => {},
    };
    Object.assign(s.deps.fix as FixDeps, { runner: hanging, sessionTimeoutMs: 50 });
    expect(await s.start()).toMatchObject({
      reason: "agent_error",
      detail: "interrupted after timeout",
    });
  });

  it("manual retry from needs_human runs again (up to 4 attempts), and paused incidents skip automatic starts", async () => {
    const s = await scenario(
      [
        goodFix({ status: "refused", detail: "r", patch: null }),
        goodFix({ status: "refused", detail: "r", patch: null }),
        goodFix({ status: "refused", detail: "r", patch: null }),
      ],
      [],
    );
    await s.start();
    expect((await s.incident()).status).toBe("needs_human");
    expect(await s.start()).toEqual({ outcome: "skipped", reason: "incident is needs_human" });
    expect(await s.start(true)).toMatchObject({ outcome: "failed", attemptNo: 2 });
    expect(await s.start(true)).toMatchObject({ outcome: "failed", attemptNo: 3 });
    // after a success-free 4th attempt the limit stops further manual retries
    s.runner.fixCalls.length = 0;
    await s.start(true);
    expect(await s.start(true)).toEqual({ outcome: "skipped", reason: "attempt limit reached" });

    // a closed (unmerged) PR pauses automatic fixes; only a human can start another attempt
    const ok = await scenario([goodFix()], [goodVerify()]);
    expect(await ok.start()).toMatchObject({ outcome: "pr_opened" });
    await withOrg(t.db, A, async (tx) => {
      const inc = await getIncident(tx, ok.incidentId);
      await appendEvents(tx, {
        orgId: A.orgId,
        streamType: "incident",
        streamId: inc.id,
        expectedVersion: inc.version,
        actor: "system",
        events: [{ type: "PullRequestClosed", payload: { prNumber: inc.prNumber as number } }],
      });
    });
    expect(await ok.incident()).toMatchObject({ status: "open", autoFixPaused: true });
    expect(await ok.start()).toEqual({
      outcome: "skipped",
      reason: "auto-fix paused after a closed pull request",
    });
  });
});
