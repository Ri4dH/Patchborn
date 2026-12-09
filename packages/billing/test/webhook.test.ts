import { describe, expect, it } from "vitest";
import { parseStripeEvent, signStripePayload, verifyStripeSignature } from "../src/webhook.js";

const SECRET = "whsec_test_secret";
const prices = { pro: "price_pro", team: "price_team" };
const now = 1_800_000_000;

describe("Stripe webhook signature (docs/09 T11)", () => {
  const raw = '{"id":"evt_1"}';
  it("accepts a valid signature, also among several v1 values", () => {
    expect(verifyStripeSignature(raw, signStripePayload(raw, SECRET, now), SECRET, now)).toBe(true);
    const h = signStripePayload(raw, SECRET, now).replace("v1=", `v1=${"0".repeat(64)},v1=`);
    expect(verifyStripeSignature(Buffer.from(raw), h, SECRET, now)).toBe(true);
  });
  it.each([
    ["wrong secret", signStripePayload(raw, "whsec_other", now), now],
    ["tampered body", signStripePayload('{"id":"evt_2"}', SECRET, now), now],
    ["replayed after 5 minutes", signStripePayload(raw, SECRET, now - 301), now],
    ["missing header", undefined, now],
    ["garbage", "t=abc,v1=zz", now],
  ])("rejects %s", (_n, header, at) => {
    expect(verifyStripeSignature(raw, header, SECRET, at)).toBe(false);
  });
});

const sub = (over: Record<string, unknown> = {}) => ({
  id: "sub_1",
  customer: "cus_1",
  status: "active",
  metadata: { orgId: "org_1" },
  items: {
    data: [
      {
        price: { id: "price_pro" },
        quantity: 3,
        current_period_start: now,
        current_period_end: now + 2_592_000,
      },
    ],
  },
  ...over,
});
const evt = (type: string, object: unknown) => ({ id: "evt_9", type, data: { object } });

describe("Stripe event parsing", () => {
  it("subscription created/updated → plan from price, status, item period", () => {
    expect(parseStripeEvent(evt("customer.subscription.updated", sub()), prices).update).toEqual({
      kind: "subscription",
      orgIdHint: "org_1",
      customerId: "cus_1",
      subscriptionId: "sub_1",
      plan: "pro",
      status: "active",
      periodStart: new Date(now * 1000),
      periodEnd: new Date((now + 2_592_000) * 1000),
    });
    const team = parseStripeEvent(
      evt(
        "customer.subscription.created",
        sub({ status: "past_due", items: { data: [{ price: { id: "price_team" } }] } }),
      ),
      prices,
    ).update;
    expect(team).toMatchObject({ plan: "team", status: "past_due", periodStart: null });
    expect(
      parseStripeEvent(
        evt(
          "customer.subscription.updated",
          sub({ items: { data: [{ price: { id: "price_other" } }] } }),
        ),
        prices,
      ).update,
    ).toMatchObject({ plan: null });
  });
  it("deleted subscription → free, canceled", () => {
    expect(
      parseStripeEvent(evt("customer.subscription.deleted", sub()), prices).update,
    ).toMatchObject({ plan: "free", status: "canceled" });
  });
  it("checkout completed, invoices, ignored types, invalid payloads", () => {
    expect(
      parseStripeEvent(
        evt("checkout.session.completed", {
          customer: "cus_1",
          subscription: "sub_1",
          client_reference_id: "org_1",
        }),
        prices,
      ).update,
    ).toEqual({
      kind: "checkout_completed",
      orgId: "org_1",
      customerId: "cus_1",
      subscriptionId: "sub_1",
    });
    expect(
      parseStripeEvent(evt("invoice.payment_failed", { customer: "cus_1" }), prices).update,
    ).toEqual({ kind: "invoice", customerId: "cus_1", paid: false });
    expect(parseStripeEvent(evt("charge.refunded", {}), prices).update).toEqual({
      kind: "ignored",
      type: "charge.refunded",
    });
    expect(() =>
      parseStripeEvent(evt("customer.subscription.updated", { id: "sub_1" }), prices),
    ).toThrow();
  });
});
