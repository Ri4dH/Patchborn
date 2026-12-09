import { newId } from "@patchborn/shared";
import type { DetectionEvent, HeartbeatRequest } from "@patchborn/shared/schemas";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAnonymous, withOrg, withSystem } from "../src/client.js";
import { NotFoundError, VersionConflictError } from "../src/errors.js";
import { appendEvents, readStream } from "../src/event-store.js";
import { schema } from "../src/index.js";
import { rebuildProjections } from "../src/rebuild.js";
import * as inc from "../src/repositories/incidents.js";
import * as notif from "../src/repositories/notifications.js";
import * as tel from "../src/repositories/telemetry.js";
import * as ten from "../src/repositories/tenancy.js";
import * as system from "../src/system.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let B: Tenant;
let aIncident: string;
let aToken: string;
let aTokenId: string;
const FP = "0123456789abcdef0123456789abcdef";

/** Drizzle wraps driver errors; match the Postgres message on the cause chain. */
async function rejectsWith(p: Promise<unknown>, re: RegExp): Promise<void> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  let msg = "";
  for (let e: unknown = err; e instanceof Error; e = (e as { cause?: unknown }).cause)
    msg += ` ${e.message}`;
  expect(msg).toMatch(re);
}

const heartbeat: HeartbeatRequest = {
  instanceId: "ins_A1",
  sdkVersion: "0.1.0",
  nodeVersion: "v24.1.0",
  framework: [{ name: "express", version: "5.3.0" }],
  libraries: [{ name: "pg", version: "8.23.1" }],
  gitSha: "abc1234",
  hostnameHash: "0123456789abcdef",
  configVersion: 1,
  mode: {
    sql_injection: "monitor",
    shell_injection: "monitor",
    path_traversal: "monitor",
    ssrf: "monitor",
    nosql_injection: "monitor",
    prompt_injection: "monitor",
  },
  uptimeSec: 10,
  counters: {
    requests: 1,
    sinkCalls: 1,
    detections: 1,
    blocks: 0,
    internalErrors: 0,
    droppedEvents: 0,
    configSignatureErrors: 0,
    p99InspectMicros: 3,
  },
  routes: [{ method: "GET", template: "/users", paramNames: [], hits: 3 }],
};

function detection(id: string): DetectionEvent {
  return {
    type: "detection",
    id,
    at: new Date().toISOString(),
    detector: "sql_injection",
    decision: "blocked",
    reason: "SQL_TOKEN_SPAN",
    severity: "critical",
    confidence: "high",
    fingerprint: FP,
    virtualPatch: false,
    sink: "pg.Client.query",
    route: { method: "GET", template: "/users", path: "/users" },
    input: { source: "query", path: "sort", snippet: "name; DROP TABLE users" },
    operationSnippet: "SELECT * FROM users ORDER BY name; DROP TABLE users",
    appFrame: { file: "src/routes/users.ts", line: 7, column: 3, function: "getUsers" },
    appFrames: [],
    gitSha: "abc1234",
    ipHash: null,
    userIdHash: null,
    probeRunId: null,
  };
}

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  B = await seedTenant(t.db, "beta");
  aIncident = newId("inc");
  await withOrg(t.db, A, async (tx) => {
    const tok = await ten.createSdkToken(tx, {
      orgId: A.orgId,
      environmentId: A.environmentId,
      kind: "live",
    });
    aToken = tok.token;
    aTokenId = tok.id;
    await tel.upsertInstance(tx, { orgId: A.orgId, environmentId: A.environmentId, heartbeat });
    await tel.upsertRoutes(tx, {
      orgId: A.orgId,
      environmentId: A.environmentId,
      routes: heartbeat.routes ?? [],
    });
    await tel.insertDetections(tx, {
      orgId: A.orgId,
      environmentId: A.environmentId,
      instanceId: "ins_A1",
      events: [detection("det_A1")],
    });
    await appendEvents(tx, {
      orgId: A.orgId,
      streamType: "incident",
      streamId: aIncident,
      expectedVersion: 0,
      actor: "system",
      events: [
        {
          type: "IncidentOpened",
          payload: {
            appId: A.appId,
            environmentId: A.environmentId,
            fingerprint: FP,
            detector: "sql_injection",
            severity: "critical",
            route: "GET /users",
            sink: "pg.Client.query",
            appFrame: null,
            origin: "production",
            firstDetectionId: "det_A1",
          },
        },
        {
          type: "DetectionRecorded",
          payload: {
            count: 1,
            blocked: 1,
            lastSeen: new Date().toISOString(),
            sampleDetectionIds: ["det_A1"],
          },
        },
      ],
    });
    await appendEvents(tx, {
      orgId: A.orgId,
      streamType: "virtual_patch",
      streamId: newId("vp"),
      expectedVersion: 0,
      actor: "system",
      events: [
        {
          type: "VirtualPatchActivated",
          payload: { environmentId: A.environmentId, fingerprint: FP, reason: "auto-shield" },
        },
      ],
    });
    await notif.recordNotification(tx, {
      orgId: A.orgId,
      incidentId: aIncident,
      channel: "email",
      kind: "incident_opened",
      recipient: "a@example.test",
    });
  });
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe("migrations and tenant data (M3.1)", () => {
  it("tenant A sees its own data through the repositories", async () => {
    await withOrg(t.db, A, async (tx) => {
      expect((await ten.listApps(tx)).map((a) => a.id)).toEqual([A.appId]);
      expect((await inc.listIncidents(tx, { appId: A.appId }))[0]).toMatchObject({
        id: aIncident,
        status: "open",
        detectionCount: 1,
        blockedCount: 1,
      });
      expect(await inc.listActiveVirtualPatches(tx, A.environmentId)).toHaveLength(1);
      expect((await ten.getEnvironment(tx, A.environmentId)).configVersion).toBe(2); // bumped by the virtual patch
      expect(await tel.listInstances(tx, [A.environmentId])).toHaveLength(1);
    });
  });
});

describe("RLS: tenant B can read or change nothing of tenant A (docs/11 §Cloud tests)", () => {
  it("every table with an org_id column has RLS enabled and a policy (invariant 7)", async () => {
    const res = await withSystem(t.db, (tx) =>
      tx.execute(sql`
        SELECT c.relname AS table, c.relrowsecurity AS rls,
               EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = c.relname) AS policy
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND NOT c.relispartition
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped)`),
    );
    const rows = res.rows as { table: string; rls: boolean; policy: boolean }[];
    expect(rows.map((r) => r.table)).toEqual(
      expect.arrayContaining(["fix_outputs", "monthly_reports", "incidents"]),
    );
    expect(rows.filter((r) => !r.rls || !r.policy).map((r) => r.table)).toEqual([]);
  });

  const asB = <T>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(t.db, B, fn);

  it.each<[string, (tx: Parameters<Parameters<typeof withOrg>[2]>[0]) => Promise<unknown>]>([
    [
      "listApps",
      async (tx) => expect((await ten.listApps(tx)).map((a) => a.id)).not.toContain(A.appId),
    ],
    ["getApp", (tx) => expect(ten.getApp(tx, A.appId)).rejects.toBeInstanceOf(NotFoundError)],
    [
      "getAppSettings",
      (tx) => expect(ten.getAppSettings(tx, A.appId)).rejects.toBeInstanceOf(NotFoundError),
    ],
    [
      "updateAppSettings",
      (tx) =>
        expect(ten.updateAppSettings(tx, A.appId, { autoFix: true })).rejects.toBeInstanceOf(
          NotFoundError,
        ),
    ],
    ["listEnvironments", async (tx) => expect(await ten.listEnvironments(tx, A.appId)).toEqual([])],
    [
      "getEnvironment",
      (tx) => expect(ten.getEnvironment(tx, A.environmentId)).rejects.toBeInstanceOf(NotFoundError),
    ],
    [
      "createSdkToken for A's env",
      (tx) =>
        expect(
          ten.createSdkToken(tx, { orgId: B.orgId, environmentId: A.environmentId, kind: "live" }),
        ).rejects.toBeInstanceOf(NotFoundError),
    ],
    [
      "listSdkTokens",
      async (tx) => expect(await ten.listSdkTokens(tx, A.environmentId)).toEqual([]),
    ],
    [
      "revokeSdkToken",
      (tx) => expect(ten.revokeSdkToken(tx, aTokenId)).rejects.toBeInstanceOf(NotFoundError),
    ],
    ["getOrg", async (tx) => expect(await ten.getOrg(tx, A.orgId)).toBeNull()],
    [
      "listInstances",
      async (tx) => expect(await tel.listInstances(tx, [A.environmentId])).toEqual([]),
    ],
    ["listRoutes", async (tx) => expect(await tel.listRoutes(tx, [A.environmentId])).toEqual([])],
    [
      "listUngroupedDetections",
      async (tx) => expect(await tel.listUngroupedDetections(tx, A.environmentId)).toEqual([]),
    ],
    [
      "listIncidentDetections",
      async (tx) => expect(await tel.listIncidentDetections(tx, aIncident)).toEqual([]),
    ],
    [
      "countDetectionsSince",
      async (tx) =>
        expect(await tel.countDetectionsSince(tx, A.environmentId, FP, new Date(0))).toBe(0),
    ],
    [
      "listIncidents",
      async (tx) => expect(await inc.listIncidents(tx, { appId: A.appId })).toEqual([]),
    ],
    [
      "getIncident",
      (tx) => expect(inc.getIncident(tx, aIncident)).rejects.toBeInstanceOf(NotFoundError),
    ],
    [
      "findActiveIncident",
      async (tx) => expect(await inc.findActiveIncident(tx, A.environmentId, FP)).toBeNull(),
    ],
    [
      "findLatestIncident",
      async (tx) => expect(await inc.findLatestIncident(tx, A.environmentId, FP)).toBeNull(),
    ],
    [
      "listIncidentsByStatus",
      async (tx) =>
        expect((await inc.listIncidentsByStatus(tx, "open")).map((i) => i.id)).not.toContain(
          aIncident,
        ),
    ],
    ["listFixAttempts", async (tx) => expect(await inc.listFixAttempts(tx, aIncident)).toEqual([])],
    [
      "incidentTimeline",
      (tx) => expect(inc.incidentTimeline(tx, aIncident)).rejects.toBeInstanceOf(NotFoundError),
    ],
    ["readStream", async (tx) => expect(await readStream(tx, "incident", aIncident)).toEqual([])],
    [
      "listActiveVirtualPatches",
      async (tx) => expect(await inc.listActiveVirtualPatches(tx, A.environmentId)).toEqual([]),
    ],
    [
      "findVirtualPatch",
      async (tx) => expect(await inc.findVirtualPatch(tx, A.environmentId, FP)).toBeNull(),
    ],
    ["incidentCounts", async (tx) => expect(await inc.incidentCounts(tx, A.appId)).toEqual([])],
    [
      "lastNotification",
      async (tx) => expect(await notif.lastNotification(tx, aIncident, "email")).toBeNull(),
    ],
    [
      "markDetectionsGrouped (no effect)",
      async (tx) => {
        await tel.markDetectionsGrouped(tx, [{ id: "det_A1", incidentId: "inc_x" }]);
      },
    ],
    [
      "appendEvents to A's incident",
      (tx) =>
        expect(
          appendEvents(tx, {
            orgId: B.orgId,
            streamType: "incident",
            streamId: aIncident,
            expectedVersion: 2,
            actor: "system",
            events: [{ type: "IncidentIgnored", payload: { reason: "x", by: "usr_x" } }],
          }),
        ).rejects.toThrow(),
    ],
  ])("%s", async (_name, fn) => {
    await asB(fn).catch((err: unknown) => {
      throw err;
    });
  });

  it("raw SQL as the app role sees no foreign rows and cannot write them", async () => {
    await withOrg(t.db, B, async (tx) => {
      for (const table of [
        "apps",
        "environments",
        "sdk_tokens",
        "domain_events",
        "incidents",
        "virtual_patches",
        "instances",
        "routes",
        "detections",
        "notifications",
      ]) {
        const res = await tx.execute(
          sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE org_id = '${A.orgId}'`),
        );
        expect((res.rows[0] as { n: number }).n, table).toBe(0);
      }
    });
    await rejectsWith(
      withOrg(t.db, B, (tx) =>
        tx
          .insert(schema.apps)
          .values({ id: newId("app"), orgId: A.orgId, name: "evil", settings: {} }),
      ),
      /row-level security/,
    );
  });

  it("A's data is untouched by B's attempts", async () => {
    await withOrg(t.db, A, async (tx) => {
      expect((await inc.getIncident(tx, aIncident)).status).toBe("open");
      expect((await tel.listIncidentDetections(tx, aIncident)).length).toBe(0); // grouping was not applied by B
      expect((await ten.getAppSettings(tx, A.appId)).autoFix).toBe(false);
      expect((await ten.listSdkTokens(tx, A.environmentId))[0]?.revokedAt).toBeNull();
    });
  });

  it("the app role cannot read auth tables or platform settings", async () => {
    await rejectsWith(
      withOrg(t.db, A, (tx) => tx.execute(sql`SELECT * FROM sessions`)),
      /permission denied/,
    );
    await rejectsWith(
      withOrg(t.db, A, (tx) => tx.execute(sql`SELECT * FROM platform_settings`)),
      /permission denied/,
    );
  });

  it("users: visible only for yourself and members of the current org", async () => {
    const seen = await withOrg(t.db, B, (tx) => tx.select().from(schema.users));
    expect(seen.map((u) => u.id)).toEqual([B.userId]);
  });
});

describe("SDK token lookup", () => {
  it("resolves a token without org context and only by exact hash", async () => {
    await withAnonymous(t.db, async (tx) => {
      expect(await ten.lookupSdkToken(tx, aToken)).toEqual({
        tokenId: aTokenId,
        orgId: A.orgId,
        environmentId: A.environmentId,
        appId: A.appId,
      });
      expect(await ten.lookupSdkToken(tx, `${aToken}x`)).toBeNull();
      const res = await tx.execute(sql`SELECT count(*)::int AS n FROM sdk_tokens`);
      expect((res.rows[0] as { n: number }).n).toBe(0); // the table itself stays invisible
    });
  });

  it("revoked tokens no longer resolve", async () => {
    const { token, id } = await withOrg(t.db, A, (tx) =>
      ten.createSdkToken(tx, { orgId: A.orgId, environmentId: A.environmentId, kind: "test" }),
    );
    await withOrg(t.db, A, (tx) => ten.revokeSdkToken(tx, id));
    expect(await withAnonymous(t.db, (tx) => ten.lookupSdkToken(tx, token))).toBeNull();
  });
});

describe("event store", () => {
  it("rejects a stale expected version with VersionConflictError (API → 409)", async () => {
    await expect(
      withOrg(t.db, A, (tx) =>
        appendEvents(tx, {
          orgId: A.orgId,
          streamType: "incident",
          streamId: aIncident,
          expectedVersion: 1,
          actor: "system",
          events: [{ type: "IncidentIgnored", payload: { reason: "dup", by: "usr_1" } }],
        }),
      ),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });

  it("only one of two concurrent appends at the same version wins", async () => {
    const id = newId("inc");
    const open = (fp: string) => ({
      type: "IncidentOpened" as const,
      payload: {
        appId: A.appId,
        environmentId: A.environmentId,
        fingerprint: fp,
        detector: "ssrf" as const,
        severity: "high" as const,
        route: null,
        sink: "fetch",
        appFrame: null,
        origin: "production" as const,
        firstDetectionId: "det_x",
      },
    });
    const results = await Promise.allSettled(
      ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"].map((fp) =>
        withOrg(t.db, A, (tx) =>
          appendEvents(tx, {
            orgId: A.orgId,
            streamType: "incident",
            streamId: id,
            expectedVersion: 0,
            actor: "system",
            events: [open(fp)],
          }),
        ),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(VersionConflictError);
  });

  it("rejects illegal transitions and invalid payloads", async () => {
    const bad = (events: Parameters<typeof appendEvents>[1]["events"]) =>
      withOrg(t.db, A, (tx) =>
        appendEvents(tx, {
          orgId: A.orgId,
          streamType: "incident",
          streamId: aIncident,
          expectedVersion: 2,
          actor: "system",
          events,
        }),
      );
    await expect(
      bad([{ type: "PullRequestMerged", payload: { prNumber: 1, mergeCommitSha: "abcdef1" } }]),
    ).rejects.toThrow(/illegal incident transition/);
    await expect(
      bad([{ type: "NeedsHuman", payload: { reason: "x".repeat(600) } }]),
    ).rejects.toThrow();
  });

  it("rebuilding projections reproduces the live state", async () => {
    const snapshot = () =>
      withOrg(t.db, A, async (tx) => ({
        incidents: (await inc.listIncidents(tx, { appId: A.appId })).map(
          ({ updatedAt: _u, ...rest }) => rest,
        ),
        vps: await inc.listActiveVirtualPatches(tx, A.environmentId),
      }));
    const live = await snapshot();
    const replayed = await withOrg(t.db, A, (tx) => rebuildProjections(tx));
    expect(replayed).toBeGreaterThan(0);
    expect(await snapshot()).toEqual(live);
    // B's rows are not affected by A's rebuild
    expect(
      await withSystem(t.db, async (tx) => (await tx.select().from(schema.incidents)).length),
    ).toBe(live.incidents.length);
  });
});

describe("system operations", () => {
  it("global kill switch bumps every environment's config version", async () => {
    const before = await withSystem(t.db, (tx) => tx.select().from(schema.environments));
    await withSystem(t.db, (tx) => system.setGlobalKillSwitch(tx, true, "user:admin"));
    expect(await withSystem(t.db, (tx) => system.getGlobalKillSwitch(tx))).toBe(true);
    const after = await withSystem(t.db, (tx) => tx.select().from(schema.environments));
    for (const env of after)
      expect(env.configVersion).toBe((before.find((b) => b.id === env.id)?.configVersion ?? 0) + 1);
    await withSystem(t.db, (tx) => system.setGlobalKillSwitch(tx, false, "user:admin"));
  });

  it("webhook deliveries are claimed once", async () => {
    expect(await withSystem(t.db, (tx) => system.claimWebhookDelivery(tx, "gh-1", "github"))).toBe(
      true,
    );
    expect(await withSystem(t.db, (tx) => system.claimWebhookDelivery(tx, "gh-1", "github"))).toBe(
      false,
    );
  });

  it("detection partitions exist for the next months", async () => {
    await withSystem(t.db, (tx) => system.ensureDetectionPartitions(tx, 3));
    const res = await withSystem(t.db, (tx) =>
      tx.execute(
        sql`SELECT count(*)::int AS n FROM pg_inherits WHERE inhparent = 'detections'::regclass`,
      ),
    );
    expect((res.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(4);
  });
});
