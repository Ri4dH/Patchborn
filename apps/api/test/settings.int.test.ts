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
const sessions: Record<string, { userId: string; email: string; sessionCreatedAt: Date }> = {};
const fake: SessionResolver = {
  resolve: async (h) => sessions[String(h["x-test-session"])] ?? null,
};

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  sessions.a = { userId: A.userId, email: "a@example.test", sessionCreatedAt: new Date() };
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

const patch = (payload: unknown) =>
  app.inject({
    method: "PATCH",
    url: `/api/apps/${A.appId}`,
    headers: { "x-test-session": "a", origin: ORIGIN },
    payload: payload as object,
  });

describe("settings rules (M5.5)", () => {
  it("auto-fix needs explicit consent, which is recorded with who and when", async () => {
    const no = await patch({ settings: { autoFix: true } });
    expect(no.statusCode).toBe(422);
    expect(no.json()).toMatchObject({
      error: { message: expect.stringMatching(/fix agent \(Anthropic\)/) },
    });
    const yes = await patch({ settings: { autoFix: true }, autoFixConsent: true });
    expect(yes.json()).toMatchObject({
      settings: { autoFix: true, autoFixConsent: { userId: A.userId } },
    });
    // consent cannot be forged through the settings object
    expect(
      (await patch({ settings: { autoFixConsent: { userId: "x", at: new Date().toISOString() } } }))
        .statusCode,
    ).toBe(422);
    // turning auto-fix off keeps the consent record
    expect((await patch({ settings: { autoFix: false } })).json()).toMatchObject({
      settings: { autoFix: false, autoFixConsent: { userId: A.userId } },
    });
  });

  it("Slack webhooks must be Slack's own host (no SSRF through settings)", async () => {
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "team" }));
    const evil = await patch({
      settings: {
        notifications: { email: true, slackWebhookUrl: "https://169.254.169.254/latest" },
      },
    });
    expect(evil.statusCode).toBe(422);
    const ok = await patch({
      settings: {
        notifications: {
          email: true,
          slackWebhookUrl: "https://hooks.slack.com/services/T0/B0/abc",
        },
      },
    });
    expect(ok.statusCode).toBe(200);
  });
});
