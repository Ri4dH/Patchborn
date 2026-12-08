import {
  appendEvents,
  getEnvironment,
  getIncident,
  incidentTimeline,
  listActiveVirtualPatches,
  listIncidents,
  listUngroupedDetections,
  updateAppSettings,
  withOrg,
} from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../src/deps.js";
import { handleGroup } from "../src/jobs/group.js";
import { LogEmailSender } from "../src/notify/email.js";
import { detection, ingest } from "./fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let jobs: InMemoryJobQueue;
let deps: WorkerDeps;
const FP1 = "11111111111111111111111111111111";
const FP2 = "22222222222222222222222222222222";
const FP3 = "33333333333333333333333333333333";

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  jobs = new InMemoryJobQueue();
  deps = {
    db: t.db,
    jobs,
    now: () => new Date(),
    log: { info: () => {}, warn: () => {} },
    email: new LogEmailSender(),
    dashboardOrigin: "http://localhost:3000",
  };
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

const group = () => handleGroup(deps, { orgId: A.orgId, environmentId: A.environmentId });
const inA = <T>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(t.db, A, fn);

describe("detections.group (M3.4)", () => {
  it("opens an incident, auto-shields it and bumps the config version", async () => {
    const before = (await inA((tx) => getEnvironment(tx, A.environmentId))).configVersion;
    await ingest(t.db, A, [
      detection(FP1),
      detection(FP1, { decision: "blocked", severity: "high" }),
    ]);
    const out = await group();
    expect(out).toEqual([
      expect.objectContaining({ fingerprint: FP1, kind: "opened", virtualPatch: true }),
    ]);
    const [inc] = await inA((tx) => listIncidents(tx, { appId: A.appId }));
    expect(inc).toMatchObject({
      status: "open",
      detector: "sql_injection",
      severity: "critical",
      route: "GET /users",
      detectionCount: 2,
      blockedCount: 1,
      origin: "production",
    });
    expect(
      (await inA((tx) => listActiveVirtualPatches(tx, A.environmentId))).map((v) => v.fingerprint),
    ).toEqual([FP1]);
    expect((await inA((tx) => getEnvironment(tx, A.environmentId))).configVersion).toBe(before + 1);
    expect(await inA((tx) => listUngroupedDetections(tx, A.environmentId))).toEqual([]);
    expect(jobs.take(QUEUES.notify)).toEqual([
      { orgId: A.orgId, incidentId: inc?.id, kind: "incident_opened" },
    ]);
    expect(jobs.take(QUEUES.fixStart)).toEqual([
      { orgId: A.orgId, incidentId: inc?.id, manual: false },
    ]);
  });

  it("records further detections on the open incident without new notifications", async () => {
    await ingest(t.db, A, [
      detection(FP1),
      detection(FP1),
      detection(FP1, { decision: "blocked" }),
    ]);
    expect((await group())[0]?.kind).toBe("recorded");
    const [inc] = await inA((tx) => listIncidents(tx, { appId: A.appId }));
    expect(inc).toMatchObject({ detectionCount: 5, blockedCount: 2 });
    expect(jobs.take(QUEUES.notify)).toEqual([]);
    const timeline = await inA((tx) => incidentTimeline(tx, inc?.id as string));
    expect(timeline.map((e) => e.type)).toEqual([
      "IncidentOpened",
      "DetectionRecorded",
      "VirtualPatchActivated",
      "DetectionRecorded",
    ]);
  });

  it("does not create a virtual patch when auto-shield is off", async () => {
    await inA((tx) => updateAppSettings(tx, A.appId, { autoShield: false }));
    await ingest(t.db, A, [detection(FP2, { detector: "ssrf", sink: "fetch", severity: "high" })]);
    expect((await group())[0]).toMatchObject({
      fingerprint: FP2,
      kind: "opened",
      virtualPatch: false,
    });
    expect(
      (await inA((tx) => listActiveVirtualPatches(tx, A.environmentId))).map((v) => v.fingerprint),
    ).toEqual([FP1]);
    await inA((tx) => updateAppSettings(tx, A.appId, { autoShield: true }));
  });

  it("suppresses fingerprints of ignored incidents", async () => {
    const inc2 = (await inA((tx) => listIncidents(tx, { appId: A.appId }))).find(
      (i) => i.fingerprint === FP2,
    );
    await inA((tx) =>
      appendEvents(tx, {
        orgId: A.orgId,
        streamType: "incident",
        streamId: inc2?.id as string,
        expectedVersion: inc2?.version as number,
        actor: `user:${A.userId}`,
        events: [{ type: "IncidentIgnored", payload: { reason: "test traffic", by: A.userId } }],
      }),
    );
    await ingest(t.db, A, [detection(FP2, { detector: "ssrf", sink: "fetch" })]);
    expect((await group())[0]?.kind).toBe("suppressed");
    expect((await inA((tx) => getIncident(tx, inc2?.id as string))).status).toBe("ignored");
  });

  it("reopens a resolved incident and re-activates its virtual patch", async () => {
    await ingest(t.db, A, [detection(FP3)]);
    await group();
    const inc = (await inA((tx) => listIncidents(tx, { appId: A.appId }))).find(
      (i) => i.fingerprint === FP3,
    );
    const id = inc?.id as string;
    // drive it to resolved: start fix → PR → merged → deployed → resolved, and lift the patch
    const steps = [
      { type: "FixAttemptStarted", payload: { fixAttemptId: "fix_1", attemptNo: 1 } },
      {
        type: "PullRequestOpened",
        payload: {
          fixAttemptId: "fix_1",
          prNumber: 7,
          prUrl: "https://github.com/acme/app/pull/7",
          branch: "fix/x",
          headSha: "abcdef1",
        },
      },
      { type: "PullRequestMerged", payload: { prNumber: 7, mergeCommitSha: "abcdef2" } },
      { type: "FixDeployed", payload: { deployedSha: "abcdef3", instanceId: "ins_1" } },
      { type: "IncidentResolved", payload: { quietPeriodHours: 24 } },
    ] as const;
    await inA((tx) =>
      appendEvents(tx, {
        orgId: A.orgId,
        streamType: "incident",
        streamId: id,
        expectedVersion: inc?.version as number,
        actor: "system",
        events: [...steps],
      }),
    );
    const vp = (await inA((tx) => listActiveVirtualPatches(tx, A.environmentId))).find(
      (v) => v.fingerprint === FP3,
    );
    await inA((tx) =>
      appendEvents(tx, {
        orgId: A.orgId,
        streamType: "virtual_patch",
        streamId: vp?.id as string,
        expectedVersion: vp?.version as number,
        actor: "system",
        events: [{ type: "VirtualPatchLifted", payload: { reason: "resolved" } }],
      }),
    );
    expect(
      (await inA((tx) => listActiveVirtualPatches(tx, A.environmentId))).some(
        (v) => v.fingerprint === FP3,
      ),
    ).toBe(false);

    await ingest(t.db, A, [detection(FP3)]);
    expect((await group())[0]).toMatchObject({ kind: "reopened", incidentId: id });
    expect((await inA((tx) => getIncident(tx, id))).status).toBe("open");
    expect(
      (await inA((tx) => listActiveVirtualPatches(tx, A.environmentId))).some(
        (v) => v.fingerprint === FP3,
      ),
    ).toBe(true);
  });

  it("a detection while verifying marks the fix ineffective and reopens the incident", async () => {
    const inc = (await inA((tx) => listIncidents(tx, { appId: A.appId }))).find(
      (i) => i.fingerprint === FP3,
    );
    const id = inc?.id as string;
    await inA((tx) =>
      appendEvents(tx, {
        orgId: A.orgId,
        streamType: "incident",
        streamId: id,
        expectedVersion: inc?.version as number,
        actor: "system",
        events: [
          { type: "FixAttemptStarted", payload: { fixAttemptId: "fix_2", attemptNo: 2 } },
          {
            type: "PullRequestOpened",
            payload: {
              fixAttemptId: "fix_2",
              prNumber: 8,
              prUrl: "https://github.com/acme/app/pull/8",
              branch: "fix/y",
              headSha: "abcdef4",
            },
          },
          { type: "PullRequestMerged", payload: { prNumber: 8, mergeCommitSha: "abcdef5" } },
          { type: "FixDeployed", payload: { deployedSha: "abcdef6", instanceId: "ins_1" } },
        ],
      }),
    );
    await ingest(t.db, A, [detection(FP3)]);
    expect((await group())[0]?.kind).toBe("ineffective");
    expect((await inA((tx) => getIncident(tx, id))).status).toBe("open");
  });

  it("a job for another org's environment sees nothing (RLS)", async () => {
    const B = await seedTenant(t.db, "beta");
    await ingest(t.db, A, [detection("44444444444444444444444444444444")]);
    await expect(
      handleGroup(deps, { orgId: B.orgId, environmentId: A.environmentId }),
    ).rejects.toThrow(/not found|environment/i);
    expect((await inA((tx) => listUngroupedDetections(tx, A.environmentId))).length).toBe(1);
  });
});
