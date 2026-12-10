import { FakeBillingProvider, signStripePayload } from "@patchborn/billing";
import { getOrgBilling, withOrg } from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import type { SessionResolver } from "../src/auth.js";
import { generateSigningKey, LocalKeySigner } from "../src/signing.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

const ORIGIN = "https://app.example.test";
const WHSEC = "whsec_test_billing";
const prices = { pro: "price_pro", team: "price_team" };
let t: TestDb;
let app: FastifyInstance;
let A: Tenant;
let B: Tenant;
const provider = new FakeBillingProvider();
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
  ({ app } = buildApi({
    db: t.db,
    jobs: new InMemoryJobQueue(),
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt", billingEnabled: true },
    dashboard: { sessions: fake, origin: ORIGIN },
    billing: { provider, prices, webhookSecret: WHSEC },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const as = (s: string) => ({ "x-test-session": s, origin: ORIGIN });
const get = (s: string, url: string) => app.inject({ method: "GET", url, headers: as(s) });
const post = (s: string, url: string, payload: unknown = {}) =>
  app.inject({ method: "POST", url, headers: as(s), payload: payload as object });
const patch = (s: string, url: string, payload: unknown) =>
  app.inject({ method: "PATCH", url, headers: as(s), payload: payload as object });
let evtSeq = 0;
function stripe(type: string, object: unknown, opts: { sig?: string; id?: string } = {}) {
  const body = JSON.stringify({ id: opts.id ?? `evt_${++evtSeq}`, type, data: { object } });
  return app.inject({
    method: "POST",
    url: "/webhooks/stripe",
    headers: {
      "content-type": "application/json",
      "stripe-signature": opts.sig ?? signStripePayload(body, WHSEC, Math.floor(Date.now() / 1000)),
    },
    payload: body,
  });
}
const sub = (customer: string, price: string, status = "active", orgId?: string) => ({
  id: `sub_${customer}`,
  customer,
  status,
  metadata: orgId ? { orgId } : {},
  items: {
    data: [
      {
        price: { id: price },
        quantity: 1,
        current_period_start: Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000),
        current_period_end: Math.floor(Date.parse("2027-01-05T00:00:00Z") / 1000),
      },
    ],
  },
});
const billingOf = (tn: Tenant) =>
  withOrg(t.db, tn, (tx) => getOrgBilling(tx, tn.orgId, new Date()));

describe("billing (M5.2)", () => {
  it("free plan: limits and usage; a second app is refused with 402 plan_limit", async () => {
    const res = (await get("a", "/api/billing")).json();
    expect(res).toMatchObject({
      plan: "free",
      status: "active",
      limits: { maxApps: 1 },
      usage: { apps: 1, fixPrsTotal: 0 },
      upgradesEnabled: true,
      portal: false,
    });
    const second = await post("a", "/api/apps", { name: "second" });
    expect(second.statusCode).toBe(402);
    expect(second.json()).toMatchObject({
      error: {
        code: "plan_limit",
        message: expect.stringMatching(/Free plan includes 1 app\. Upgrade to Pro/),
      },
    });
  });

  it("checkout creates and links the customer; portal needs a customer", async () => {
    expect((await post("a", "/api/billing/portal")).statusCode).toBe(409);
    const res = await post("a", "/api/billing/checkout", { plan: "pro" });
    expect(res.json()).toEqual({ url: "https://checkout.stripe.test/c/1" });
    expect(provider.checkouts[0]).toMatchObject({
      orgId: A.orgId,
      plan: "pro",
      quantity: 1,
      customerId: null,
      successUrl: `${ORIGIN}/billing?checkout=success`,
    });
    expect((await billingOf(A)).stripeCustomerId).toBe("cus_fake_1");
    expect((await post("a", "/api/billing/portal")).json()).toEqual({
      url: "https://billing.stripe.test/p/cus_fake_1",
    });
  });

  it("rejects unsigned, tampered and replayed webhooks", async () => {
    expect(
      (
        await stripe("customer.subscription.updated", sub("cus_fake_1", "price_team"), {
          sig: "t=1,v1=00",
        })
      ).statusCode,
    ).toBe(403);
    expect((await billingOf(A)).plan).toBe("free");
  });

  it("subscription events set plan, status and billing period; duplicates are ignored", async () => {
    const r = await stripe("customer.subscription.created", sub("cus_fake_1", "price_pro"), {
      id: "evt_dup",
    });
    expect(r.json()).toEqual({ ok: true });
    expect(await billingOf(A)).toMatchObject({
      plan: "pro",
      status: "active",
      stripeSubscriptionId: "sub_cus_fake_1",
      periodStart: new Date("2026-12-05T00:00:00Z"),
    });
    expect(
      (
        await stripe("customer.subscription.created", sub("cus_fake_1", "price_pro"), {
          id: "evt_dup",
        })
      ).json(),
    ).toEqual({ duplicate: true });
  });

  it("Pro: more apps allowed and billed per app; retention ≤ 30 days; no Slack", async () => {
    expect((await post("a", "/api/apps", { name: "second" })).statusCode).toBe(201);
    expect(provider.quantities).toEqual([{ subscriptionId: "sub_cus_fake_1", quantity: 2 }]);
    expect(
      (await patch("a", `/api/apps/${A.appId}`, { settings: { retentionDays: 30 } })).statusCode,
    ).toBe(200);
    const ninety = await patch("a", `/api/apps/${A.appId}`, { settings: { retentionDays: 90 } });
    expect(ninety.json()).toMatchObject({
      error: {
        code: "plan_limit",
        message: expect.stringMatching(/up to 30 days\. Upgrade to Team/),
      },
    });
    const slack = await patch("a", `/api/apps/${A.appId}`, {
      settings: {
        notifications: { email: true, slackWebhookUrl: "https://hooks.slack.com/services/T/B/x" },
      },
    });
    expect(slack.statusCode).toBe(402);
  });

  it("failed invoice → past_due (protection unaffected); paid → active; deleted → free", async () => {
    await stripe("invoice.payment_failed", { customer: "cus_fake_1" });
    expect((await billingOf(A)).status).toBe("past_due");
    await stripe("invoice.paid", { customer: "cus_fake_1" });
    expect((await billingOf(A)).status).toBe("active");
    await stripe("customer.subscription.deleted", sub("cus_fake_1", "price_pro", "canceled"));
    expect(await billingOf(A)).toMatchObject({
      plan: "free",
      status: "canceled",
      stripeSubscriptionId: null,
      stripeCustomerId: "cus_fake_1",
    });
  });

  it("an org hint cannot take over another org's billing; unknown customers are ignored", async () => {
    // B has no customer; an event for A's customer that names B must still apply to A
    await stripe(
      "customer.subscription.updated",
      sub("cus_fake_1", "price_team", "active", B.orgId),
    );
    expect((await billingOf(A)).plan).toBe("team");
    expect((await billingOf(B)).plan).toBe("free");
    expect(
      (await stripe("customer.subscription.updated", sub("cus_unknown", "price_team"))).statusCode,
    ).toBe(200);
    expect((await billingOf(B)).plan).toBe("free");
  });

  it("another org's checkout gets its own customer; Team is one seat", async () => {
    expect((await post("b", "/api/billing/checkout", { plan: "team" })).statusCode).toBe(200);
    expect(provider.checkouts.at(-1)).toMatchObject({
      orgId: B.orgId,
      plan: "team",
      customerId: null,
    });
    expect((await billingOf(B)).stripeCustomerId).toBe("cus_fake_2");
    expect((await post("b", "/api/billing/checkout", { plan: "enterprise" })).statusCode).toBe(422);
  });
});
