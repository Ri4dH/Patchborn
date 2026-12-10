import { InMemoryJobQueue } from "@patchborn/jobs";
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
const sessions: Record<string, { userId: string; email: string; sessionCreatedAt: Date }> = {};
const fake: SessionResolver = {
  resolve: async (h) => sessions[String(h["x-test-session"])] ?? null,
};

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  sessions.a = { userId: A.userId, email: "a@example.test", sessionCreatedAt: new Date() };
  // billing off (the default): a self-hosted install
  ({ app } = buildApi({
    db: t.db,
    jobs: new InMemoryJobQueue(),
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt" },
    dashboard: { sessions: fake, origin: ORIGIN },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  app.inject({
    method,
    url,
    headers: { "x-test-session": "a", origin: ORIGIN },
    ...(payload ? { payload: payload as object } : {}),
  });

describe("self-hosted mode: billing off, nothing limited (ADR-0033)", () => {
  it("allows more apps, 90-day retention, Slack webhooks and monthly reports on the default plan", async () => {
    expect((await call("POST", "/api/apps", { name: "second" })).statusCode).toBe(201);
    expect((await call("POST", "/api/apps", { name: "third" })).statusCode).toBe(201);
    expect(
      (await call("PATCH", `/api/apps/${A.appId}`, { settings: { retentionDays: 90 } })).statusCode,
    ).toBe(200);
    expect(
      (
        await call("PATCH", `/api/apps/${A.appId}`, {
          settings: {
            notifications: {
              email: true,
              slackWebhookUrl: "https://hooks.slack.com/services/T/B/x",
            },
          },
        })
      ).statusCode,
    ).toBe(200);
    const month = new Date().toISOString().slice(0, 7);
    expect((await call("GET", `/api/apps/${A.appId}/reports/${month}`)).statusCode).toBe(200);
  });

  it("reports itself as self-hosted with no limits and no upgrades", async () => {
    expect((await call("GET", "/api/billing")).json()).toMatchObject({
      billingEnabled: false,
      upgradesEnabled: false,
      limits: { maxApps: null, fixPrs: { limit: null }, slack: true },
    });
    expect((await call("POST", "/api/billing/checkout", { plan: "pro" })).statusCode).toBe(404); // Stripe routes not mounted
  });
});
