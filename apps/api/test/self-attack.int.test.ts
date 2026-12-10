import { createApp, createSelfAttackRun, setOrgBilling, withOrg } from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import type { SessionResolver } from "../src/auth.js";
import { generateSigningKey, LocalKeySigner } from "../src/signing.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

const ORIGIN = "https://app.example.test";
let t: TestDb;
let app: FastifyInstance;
let A: Tenant;
let B: Tenant;
let stagingId = "";
const jobs = new InMemoryJobQueue();
const sessions: Record<string, { userId: string; email: string; sessionCreatedAt: Date }> = {};
const fake: SessionResolver = {
  resolve: async (h) => sessions[String(h["x-test-session"])] ?? null,
};

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  B = await seedTenant(t.db, "beta");
  sessions.a = { userId: A.userId, email: "a@example.test", sessionCreatedAt: new Date() };
  sessions.b = { userId: B.userId, email: "b@example.test", sessionCreatedAt: new Date() };
  stagingId = await withOrg(t.db, A, async (tx) => {
    const { environments } = await createApp(tx, {
      orgId: A.orgId,
      name: "shop",
      environments: ["staging"],
    });
    return (environments[0] as { id: string }).id;
  });
  ({ app } = buildApi({
    db: t.db,
    jobs,
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: {
      ipSaltSecret: "salt",
      billingEnabled: true,
      probeKeySecret: "probe-secret-probe-secret-0000000",
    },
    dashboard: { sessions: fake, origin: ORIGIN },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const call = (s: string, method: "GET" | "PATCH" | "POST", url: string, payload?: unknown) =>
  app.inject({
    method,
    url,
    headers: { "x-test-session": s, origin: ORIGIN },
    ...(payload ? { payload: payload as object } : {}),
  });
const enable = {
  enabled: true,
  baseUrl: "https://staging.shop.example",
  allowMutatingMethods: false,
};

describe("self-attack settings and runs (M6.2, docs/08)", () => {
  it("never for production; Pro/Team only; needs an acknowledgement", async () => {
    expect(
      (
        await call("a", "PATCH", `/api/environments/${A.environmentId}/self-attack`, {
          ...enable,
          acknowledge: true,
        })
      ).json(),
    ).toMatchObject({
      error: { code: "state_conflict", message: expect.stringMatching(/never production/) },
    });
    expect(
      (
        await call("a", "PATCH", `/api/environments/${stagingId}/self-attack`, {
          ...enable,
          acknowledge: true,
        })
      ).statusCode,
    ).toBe(402);
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "pro" }));
    expect(
      (await call("a", "PATCH", `/api/environments/${stagingId}/self-attack`, enable)).json(),
    ).toMatchObject({ error: { message: expect.stringMatching(/acknowledge/) } });
    const ok = await call("a", "PATCH", `/api/environments/${stagingId}/self-attack`, {
      ...enable,
      acknowledge: true,
    });
    expect(ok.json()).toMatchObject({
      settings: { enabled: true, allowMutatingMethods: false, acknowledgedBy: A.userId },
    });
    expect(
      (
        await call("a", "PATCH", `/api/environments/${stagingId}/self-attack`, {
          ...enable,
          baseUrl: "https://user:pw@staging.example",
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await call("a", "PATCH", `/api/environments/${stagingId}/self-attack`, {
          ...enable,
          baseUrl: "file:///etc/passwd",
        })
      ).statusCode,
    ).toBe(422);
  });

  it("starts one run at a time; other orgs see nothing", async () => {
    expect(
      (await call("a", "POST", `/api/environments/${stagingId}/self-attack/runs`)).statusCode,
    ).toBe(202);
    expect(jobs.take(QUEUES.selfAttack)).toEqual([
      { orgId: A.orgId, environmentId: stagingId, trigger: "manual" },
    ]);
    await withOrg(t.db, A, (tx) =>
      createSelfAttackRun(tx, {
        id: "prb_1",
        orgId: A.orgId,
        environmentId: stagingId,
        trigger: "manual",
        nonce: "n0nce-n0nce",
      }),
    );
    expect(
      (await call("a", "POST", `/api/environments/${stagingId}/self-attack/runs`)).json(),
    ).toMatchObject({
      error: { code: "state_conflict", message: expect.stringMatching(/already in progress/) },
    });
    expect(
      (await call("a", "GET", `/api/environments/${stagingId}/self-attack`)).json(),
    ).toMatchObject({ environment: "staging", runs: [{ id: "prb_1", status: "verifying" }] });
    expect((await call("b", "GET", `/api/environments/${stagingId}/self-attack`)).statusCode).toBe(
      404,
    );
    expect(
      (
        await call("b", "PATCH", `/api/environments/${stagingId}/self-attack`, {
          enabled: false,
          baseUrl: null,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("probe keys appear in the signed config of the opted-in staging environment only", async () => {
    const { createSdkToken } = await import("@patchborn/db");
    const token = await withOrg(t.db, A, (tx) =>
      createSdkToken(tx, { orgId: A.orgId, environmentId: stagingId, kind: "test" }),
    );
    const hb = {
      instanceId: "ins_s1",
      sdkVersion: "0.1.0-beta.0",
      nodeVersion: "v24.22.3",
      framework: [],
      libraries: [],
      gitSha: "unknown",
      hostnameHash: "0123456789abcdef",
      configVersion: null,
      mode: {
        sql_injection: "monitor",
        shell_injection: "monitor",
        path_traversal: "monitor",
        ssrf: "monitor",
      },
      uptimeSec: 5,
      counters: {
        requests: 0,
        sinkCalls: 0,
        detections: 0,
        blocks: 0,
        internalErrors: 0,
        droppedEvents: 0,
        configSignatureErrors: 0,
        p99InspectMicros: 0,
      },
    };
    const res = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: { authorization: `Bearer ${token.token}` },
      payload: hb,
    });
    const cfg = (res.json() as { config: { probe: { enabled: boolean; nonceKeys: unknown[] } } })
      .config;
    expect(cfg.probe.enabled).toBe(true);
    expect(cfg.probe.nonceKeys).toHaveLength(1);
    const prod = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: { authorization: `Bearer ${A.token}` },
      payload: { ...hb, instanceId: "ins_p1" },
    });
    expect((prod.json() as { config: { probe: { enabled: boolean } } }).config.probe.enabled).toBe(
      false,
    );
  });
});
