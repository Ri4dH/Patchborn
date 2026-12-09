import { gzipSync } from "node:zlib";
import {
  listIncidentDetections,
  listInstances,
  listUngroupedDetections,
  schema,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import type { DetectionEvent, HeartbeatRequest, SignedSdkConfig } from "@patchborn/shared/schemas";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import { generateSigningKey, LocalKeySigner, verifySignedConfig } from "../src/signing.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
let app: FastifyInstance;
let jobs: InMemoryJobQueue;
let clock = Date.parse("2026-12-08T10:00:00Z");
const key = generateSigningKey();

const hb = (instanceId = "ins_1", over: Partial<HeartbeatRequest> = {}): HeartbeatRequest => ({
  instanceId,
  sdkVersion: "0.1.0-beta.0",
  nodeVersion: "v24.22.3",
  framework: [{ name: "express", version: "5.3.0" }],
  libraries: [{ name: "pg", version: "8.23.1" }],
  gitSha: "abc1234",
  hostnameHash: "0123456789abcdef",
  configVersion: null,
  mode: {
    sql_injection: "monitor",
    shell_injection: "monitor",
    path_traversal: "monitor",
    ssrf: "monitor",
    nosql_injection: "monitor",
    prompt_injection: "monitor",
  },
  uptimeSec: 5,
  counters: {
    requests: 3,
    sinkCalls: 5,
    detections: 1,
    blocks: 0,
    internalErrors: 0,
    droppedEvents: 0,
    configSignatureErrors: 0,
    p99InspectMicros: 4,
  },
  routes: [{ method: "GET", template: "/users", paramNames: [], hits: 2 }],
  ...over,
});

const det = (id: string, over: Partial<DetectionEvent> = {}): DetectionEvent => ({
  type: "detection",
  id,
  at: new Date(clock).toISOString(),
  detector: "sql_injection",
  decision: "detected",
  reason: "SQL_TOKEN_SPAN",
  severity: "critical",
  confidence: "high",
  fingerprint: "0123456789abcdef0123456789abcdef",
  virtualPatch: false,
  sink: "pg.Client.query",
  route: { method: "GET", template: "/users", path: "/users" },
  input: { source: "query", path: "sort", snippet: "name; DROP TABLE users" },
  operationSnippet: "SELECT id FROM users ORDER BY name; DROP TABLE users",
  appFrame: { file: "src/routes/users.ts", line: 7, column: 3, function: "getUsers" },
  appFrames: [],
  gitSha: "abc1234",
  ipHash: null,
  userIdHash: null,
  probeRunId: null,
  ...over,
});

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  jobs = new InMemoryJobQueue();
  ({ app } = buildApi({
    db: t.db,
    jobs,
    signer: LocalKeySigner.fromPem("k1", key.privatePem),
    env: { ipSaltSecret: "salt" },
    now: () => clock,
  }));
}, 180_000);

afterAll(async () => {
  await app?.close();
  await t?.stop();
});

describe("POST /v1/sdk/heartbeat (M3.2)", () => {
  it("records the instance and routes and returns a signed config with an ETag", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: auth(A.token),
      payload: hb(),
    });
    expect(res.statusCode).toBe(200);
    const signed = res.json() as SignedSdkConfig;
    expect(verifySignedConfig(signed, key.publicKeyBase64)).toBe(true);
    expect(signed.config).toMatchObject({
      appId: A.appId,
      environmentId: A.environmentId,
      version: 1,
      killSwitch: false,
    });
    expect(res.headers.etag).toBe('"1"');
    const instances = await withOrg(t.db, A, (tx) => listInstances(tx, [A.environmentId]));
    expect(instances[0]).toMatchObject({ id: "ins_1", nodeVersion: "v24.22.3", gitSha: "abc1234" });
    expect(jobs.jobs.some((j) => j.queue === "fix.verify-deploy")).toBe(true);
  });

  it("returns 304 when If-None-Match matches the config version", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: { ...auth(A.token), "if-none-match": '"1"' },
      payload: hb("ins_2"),
    });
    expect(res.statusCode).toBe(304);
  });

  it("rate-limits to 2 heartbeats per minute per instance (429 + Retry-After)", async () => {
    for (let i = 0; i < 2; i++)
      await app.inject({
        method: "POST",
        url: "/v1/sdk/heartbeat",
        headers: auth(A.token),
        payload: hb("ins_rl"),
      });
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: auth(A.token),
      payload: hb("ins_rl"),
    });
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("rejects missing, malformed and unknown tokens with 401", async () => {
    for (const headers of [
      {},
      { authorization: "Bearer nope" },
      auth(`${A.token.slice(0, -4)}AAAA`),
    ]) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/sdk/heartbeat",
        headers,
        payload: hb(),
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: { code: "invalid_token" } });
    }
  });

  it("validates the body (422 with issues)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: auth(A.token),
      payload: { instanceId: "x" },
    });
    expect(res.statusCode).toBe(422);
    expect((res.json() as { error: { issues: unknown[] } }).error.issues.length).toBeGreaterThan(0);
  });

  it("serves the global kill switch within the next heartbeat (new version, all modes off)", async () => {
    await withSystem(t.db, (tx) => system.setGlobalKillSwitch(tx, true, "user:admin"));
    clock += 61_000; // past rate-limit window and kill-switch cache
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: { ...auth(A.token), "if-none-match": '"1"' },
      payload: hb("ins_ks"),
    });
    expect(res.statusCode).toBe(200);
    const cfg = (res.json() as SignedSdkConfig).config;
    expect(cfg.killSwitch).toBe(true);
    expect(Object.values(cfg.modes).every((m) => m === "off")).toBe(true);
    await withSystem(t.db, (tx) => system.setGlobalKillSwitch(tx, false, "user:admin"));
  });
});

describe("POST /v1/sdk/events (M3.2)", () => {
  it("accepts a gzip batch, re-redacts, stores and schedules grouping", async () => {
    const batch = {
      instanceId: "ins_1",
      sentAt: new Date(clock).toISOString(),
      events: [
        det("det_1", { input: { source: "body", path: "email", snippet: "carol@example.com" } }),
        det("det_2"),
        { type: "detection", id: "det_bad" },
      ],
    };
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/events",
      headers: { ...auth(A.token), "content-type": "application/json", "content-encoding": "gzip" },
      payload: gzipSync(JSON.stringify(batch)),
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ accepted: 2, rejected: [{ id: "det_bad" }] });
    const rows = await withOrg(t.db, A, (tx) => listUngroupedDetections(tx, A.environmentId));
    expect(rows.map((r) => r.id).sort()).toEqual(["det_1", "det_2"]);
    const stored = rows.find((r) => r.id === "det_1");
    expect((stored?.input as { snippet?: string } | undefined)?.snippet).toBe("c***@e***.com");
    expect(jobs.jobs.filter((j) => j.queue === "detections.group")).toHaveLength(1);
  });

  it("is idempotent per event id (SDK retries)", async () => {
    const batch = {
      instanceId: "ins_1",
      sentAt: new Date(clock).toISOString(),
      events: [det("det_1"), det("det_3")],
    };
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/events",
      headers: auth(A.token),
      payload: batch,
    });
    expect(res.statusCode).toBe(202);
    const rows = await withOrg(t.db, A, (tx) => listUngroupedDetections(tx, A.environmentId));
    expect(rows.map((r) => r.id).sort()).toEqual(["det_1", "det_2", "det_3"]);
  });

  it("rejects bodies over 1 MB with 413 and bad gzip with 422", async () => {
    const big = {
      instanceId: "ins_1",
      sentAt: new Date(clock).toISOString(),
      events: [det("det_big", { operationSnippet: "x".repeat(2_000_000) })],
    };
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/events",
      headers: auth(A.token),
      payload: big,
    });
    expect(res.statusCode).toBe(413);
    const bad = await app.inject({
      method: "POST",
      url: "/v1/sdk/events",
      headers: { ...auth(A.token), "content-type": "application/json", "content-encoding": "gzip" },
      payload: Buffer.from("not gzip"),
    });
    expect(bad.statusCode).toBe(422);
  });

  it("caps batches at 500 events", async () => {
    const events = Array.from({ length: 501 }, (_, i) => det(`det_many_${i}`));
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/events",
      headers: auth(A.token),
      payload: { instanceId: "ins_1", sentAt: new Date(clock).toISOString(), events },
    });
    expect(res.statusCode).toBe(422);
  });

  it("never stores data for another tenant's environment", async () => {
    const B = await seedTenant(t.db, "beta");
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/events",
      headers: auth(B.token),
      payload: {
        instanceId: "ins_b",
        sentAt: new Date(clock).toISOString(),
        events: [det("det_b1")],
      },
    });
    expect(res.statusCode).toBe(202);
    const aRows = await withOrg(t.db, A, (tx) => tx.select().from(schema.detections));
    expect(aRows.some((r) => r.id === "det_b1")).toBe(false);
    expect(await withOrg(t.db, A, (tx) => listIncidentDetections(tx, "inc_none"))).toEqual([]);
  });
});
