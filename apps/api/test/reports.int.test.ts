import { setOrgBilling, withOrg } from "@patchborn/db";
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
let B: Tenant;
const sessions: Record<string, { userId: string; email: string; sessionCreatedAt: Date }> = {};
const fake: SessionResolver = {
  resolve: async (h) => sessions[String(h["x-test-session"])] ?? null,
};
const month = new Date().toISOString().slice(0, 7);

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  B = await seedTenant(t.db, "beta");
  sessions.a = { userId: A.userId, email: "a@example.test", sessionCreatedAt: new Date() };
  sessions.b = { userId: B.userId, email: "b@example.test", sessionCreatedAt: new Date() };
  ({ app } = buildApi({
    db: t.db,
    jobs: new InMemoryJobQueue(),
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt", billingEnabled: true },
    dashboard: { sessions: fake, origin: ORIGIN },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const get = (s: string, url: string) =>
  app.inject({ method: "GET", url, headers: { "x-test-session": s, origin: ORIGIN } });

describe("monthly report API (M5.3)", () => {
  it("is a Pro/Team feature", async () => {
    const r = await get("a", `/api/apps/${A.appId}/reports/${month}`);
    expect(r.statusCode).toBe(402);
    expect(r.json()).toMatchObject({ error: { code: "plan_limit" } });
  });

  it("returns JSON and a PDF download; other orgs get 404; future months 422", async () => {
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "pro" }));
    const json = await get("a", `/api/apps/${A.appId}/reports/${month}`);
    expect(json.json()).toMatchObject({
      appId: A.appId,
      month,
      preliminary: true,
      attacks: { total: 0 },
    });
    const pdf = await get("a", `/api/apps/${A.appId}/reports/${month}?format=pdf`);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.headers["content-disposition"]).toBe(
      `attachment; filename="alpha-app-${month}.pdf"`,
    );
    expect(pdf.rawPayload.subarray(0, 8).toString()).toBe("%PDF-1.4");
    expect((await get("b", `/api/apps/${A.appId}/reports/${month}`)).statusCode).toBe(404);
    expect((await get("a", `/api/apps/${A.appId}/reports/2999-01`)).statusCode).toBe(422);
    expect((await get("a", `/api/apps/${A.appId}/reports/2026-13`)).statusCode).toBe(422);
  });
});
