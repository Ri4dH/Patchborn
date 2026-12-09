import { listIncidents, updateAppSettings, withOrg } from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../src/deps.js";
import { drainInMemory } from "../src/handlers.js";
import { handleGroup } from "../src/jobs/group.js";
import { DEBOUNCE_MS, handleNotify } from "../src/jobs/notify.js";
import { LogEmailSender } from "../src/notify/email.js";
import { detection, ingest } from "./fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let email: LogEmailSender;
let jobs: InMemoryJobQueue;
let clock = new Date("2026-12-08T10:00:00Z");
let deps: WorkerDeps;

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  email = new LogEmailSender();
  jobs = new InMemoryJobQueue();
  deps = {
    db: t.db,
    jobs,
    now: () => clock,
    log: { info: () => {}, warn: () => {} },
    email,
    dashboardOrigin: "https://app.example.test",
  };
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("notifications (M3.7)", () => {
  it("sends exactly one email per new incident, however many attacks follow", async () => {
    const FP = "66666666666666666666666666666666";
    await ingest(t.db, A, [detection(FP, { decision: "blocked" })]);
    await handleGroup(deps, { orgId: A.orgId, environmentId: A.environmentId });
    for (let i = 0; i < 5; i++) {
      await ingest(t.db, A, [detection(FP), detection(FP)]);
      jobs.jobs.push({
        queue: QUEUES.group,
        data: { orgId: A.orgId, environmentId: A.environmentId },
      });
    }
    await drainInMemory(deps, jobs);
    expect(email.sent).toHaveLength(1);
    const m = email.sent[0];
    expect(m?.to).toContain("@example.test");
    expect(m?.subject).toMatch(/^Blocked: SQL injection attempt on GET \/users/);
    expect(m?.text).toContain("Someone tried to make your database run extra commands");
    expect(m?.text).toContain("https://app.example.test/incidents/inc_");
    expect(m?.text).not.toContain("DROP TABLE"); // no payloads in email
  });

  it("debounces a second message for the same incident within an hour", async () => {
    const [inc] = await withOrg(t.db, A, (tx) => listIncidents(tx, { appId: A.appId }));
    const id = inc?.id as string;
    expect(
      await handleNotify(deps, { orgId: A.orgId, incidentId: id, kind: "incident_opened" }),
    ).toEqual({ sent: 0, slack: false, skipped: "debounced" });
    clock = new Date(clock.getTime() + DEBOUNCE_MS + 1000);
    expect(
      (await handleNotify(deps, { orgId: A.orgId, incidentId: id, kind: "fix_proposed" })).sent,
    ).toBe(1);
    expect(email.sent[1]?.subject).toMatch(/^Fix ready to review/);
  });

  it("respects the email opt-out", async () => {
    await withOrg(t.db, A, (tx) =>
      updateAppSettings(tx, A.appId, { notifications: { email: false, slackWebhookUrl: null } }),
    );
    const [inc] = await withOrg(t.db, A, (tx) => listIncidents(tx, { appId: A.appId }));
    clock = new Date(clock.getTime() + 2 * DEBOUNCE_MS);
    expect(
      await handleNotify(deps, {
        orgId: A.orgId,
        incidentId: inc?.id as string,
        kind: "needs_human",
      }),
    ).toEqual({ sent: 0, slack: false, skipped: "email disabled" });
  });
});
