import { createHmac, timingSafeEqual } from "node:crypto";
import type { Plan } from "@patchborn/shared";
import { z } from "zod";
import type { PriceIds } from "./types.js";

/**
 * Verifies a `Stripe-Signature` header (`t=<unix>,v1=<hex>[,v1=…]`): HMAC-SHA256 of
 * `${t}.${rawBody}` with the endpoint secret, within a replay window (docs/09 T11).
 */
export function verifyStripeSignature(
  raw: Buffer | string,
  header: string | undefined,
  secret: string,
  nowSec: number,
  toleranceSec = 300,
): boolean {
  if (!header || header.length > 2000) return false;
  const parts = header.split(",").map((p) => p.split("=", 2) as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!Number.isInteger(t) || Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${t}.`).update(raw).digest();
  return parts
    .filter(([k, v]) => k === "v1" && /^[0-9a-f]{64}$/.test(v ?? ""))
    .some(([, v]) => timingSafeEqual(Buffer.from(v, "hex"), expected));
}

/** Test helper: a valid signature header for `raw`. */
export function signStripePayload(raw: string, secret: string, t: number): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
}

const Id = z.string().min(1).max(255);
const Metadata = z.record(z.string(), z.string()).optional();
const Subscription = z.object({
  id: Id,
  customer: Id,
  status: z.string(),
  metadata: Metadata,
  items: z.object({
    data: z.array(
      z.object({
        price: z.object({ id: Id }),
        quantity: z.number().optional(),
        current_period_start: z.number().int().optional(),
        current_period_end: z.number().int().optional(),
      }),
    ),
  }),
});
const CheckoutSession = z.object({
  customer: Id.nullable(),
  subscription: Id.nullable(),
  client_reference_id: Id.nullable().optional(),
  metadata: Metadata,
});
const Invoice = z.object({ customer: Id });
const Envelope = z.object({ id: Id, type: z.string(), data: z.object({ object: z.unknown() }) });

export type BillingStatus = "active" | "past_due" | "canceled";

export type BillingUpdate =
  | {
      kind: "subscription";
      orgIdHint: string | null;
      customerId: string;
      subscriptionId: string;
      /** null when the price is not one of ours (left unchanged). */
      plan: Plan | null;
      status: BillingStatus;
      periodStart: Date | null;
      periodEnd: Date | null;
    }
  | {
      kind: "checkout_completed";
      orgId: string | null;
      customerId: string;
      subscriptionId: string | null;
    }
  | { kind: "invoice"; customerId: string; paid: boolean }
  | { kind: "ignored"; type: string };

function statusOf(s: string): BillingStatus {
  if (s === "active" || s === "trialing") return "active";
  if (s === "canceled" || s === "incomplete_expired") return "canceled";
  return "past_due"; // past_due, unpaid, incomplete, paused
}

/** Parses the Stripe events the platform handles (docs/06 §Webhooks) into billing updates. */
export function parseStripeEvent(
  body: unknown,
  prices: PriceIds,
): { id: string; type: string; update: BillingUpdate } {
  const e = Envelope.parse(body);
  const obj = e.data.object;
  switch (e.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const s = Subscription.parse(obj);
      const item = s.items.data[0];
      const price = item?.price.id;
      const deleted = e.type === "customer.subscription.deleted";
      const status = deleted ? "canceled" : statusOf(s.status);
      const plan: Plan | null =
        status === "canceled"
          ? "free"
          : price === prices.pro
            ? "pro"
            : price === prices.team
              ? "team"
              : null;
      const sec = (n: number | undefined) => (n === undefined ? null : new Date(n * 1000));
      return {
        id: e.id,
        type: e.type,
        update: {
          kind: "subscription",
          orgIdHint: s.metadata?.orgId ?? null,
          customerId: s.customer,
          subscriptionId: s.id,
          plan,
          status,
          periodStart: sec(item?.current_period_start),
          periodEnd: sec(item?.current_period_end),
        },
      };
    }
    case "checkout.session.completed": {
      const c = CheckoutSession.parse(obj);
      if (!c.customer) return { id: e.id, type: e.type, update: { kind: "ignored", type: e.type } };
      return {
        id: e.id,
        type: e.type,
        update: {
          kind: "checkout_completed",
          orgId: c.client_reference_id ?? c.metadata?.orgId ?? null,
          customerId: c.customer,
          subscriptionId: c.subscription,
        },
      };
    }
    case "invoice.paid":
    case "invoice.payment_failed":
      return {
        id: e.id,
        type: e.type,
        update: {
          kind: "invoice",
          customerId: Invoice.parse(obj).customer,
          paid: e.type === "invoice.paid",
        },
      };
    default:
      return { id: e.id, type: e.type, update: { kind: "ignored", type: e.type } };
  }
}
