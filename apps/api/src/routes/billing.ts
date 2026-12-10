import {
  type BillingProvider,
  type PriceIds,
  parseStripeEvent,
  verifyStripeSignature,
} from "@patchborn/billing";
import {
  countApps,
  fixPrsByApp,
  getOrgBilling,
  listApps,
  setOrgBilling,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { limitsFor } from "@patchborn/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { dashboardPrincipal, requireAdmin } from "../plugins/session.js";

/** Stripe wiring (docs/06 §Webhooks); absent → billing endpoints answer, upgrades are off. */
export interface BillingOptions {
  provider: BillingProvider;
  prices: PriceIds;
  webhookSecret: string;
}

const Checkout = z.object({ plan: z.enum(["pro", "team"]) });

/** Billing endpoints for the dashboard and the Stripe webhook (M5.2). */
export function registerBillingRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const dashboard = deps.dashboard;
  const billing = deps.billing;
  if (dashboard) {
    const auth = (req: FastifyRequest) =>
      dashboardPrincipal(req, deps.db, dashboard.sessions, dashboard.origin);

    /** Plan, status, limits and this period's usage. */
    app.get("/api/billing", async (req) => {
      const p = await auth(req);
      return withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, async (tx) => {
        const b = await getOrgBilling(tx, p.orgId, new Date(deps.now()));
        const byApp = await fixPrsByApp(tx, p.orgId, b.periodStart);
        const apps = await listApps(tx);
        return {
          plan: b.plan,
          status: b.status,
          periodStart: b.periodStart,
          periodEnd: b.periodEnd,
          limits: limitsFor(b.plan, deps.env.billingEnabled === true),
          usage: {
            apps: apps.length,
            fixPrs: apps.map((a) => ({ appId: a.id, name: a.name, used: byApp[a.id] ?? 0 })),
            fixPrsTotal: Object.values(byApp).reduce((s, n) => s + n, 0),
          },
          upgradesEnabled: billing !== null,
          billingEnabled: deps.env.billingEnabled === true,
          portal: b.stripeCustomerId !== null && billing !== null,
        };
      });
    });

    if (billing) {
      app.post("/api/billing/checkout", async (req) => {
        const p = await auth(req);
        requireAdmin(p);
        const { plan } = Checkout.parse(req.body);
        const scope = { orgId: p.orgId, userId: p.userId };
        const { b, apps, org } = await withOrg(deps.db, scope, async (tx) => ({
          b: await getOrgBilling(tx, p.orgId, new Date(deps.now())),
          apps: await countApps(tx, p.orgId),
          org: await system.orgName(tx, p.orgId),
        }));
        if (b.plan === plan && b.status !== "canceled")
          throw new ApiError("state_conflict", `You are already on ${plan}.`);
        if (b.stripeSubscriptionId && b.plan !== "free") {
          throw new ApiError("state_conflict", "Change your plan in the billing portal.");
        }
        const limit = limitsFor(plan, deps.env.billingEnabled === true).maxApps;
        if (limit !== null && apps > limit)
          throw new ApiError(
            "plan_limit",
            `This plan includes up to ${limit} apps; you have ${apps}.`,
          );
        const out = await billing.provider.createCheckout({
          orgId: p.orgId,
          orgName: org ?? p.orgId,
          customerId: b.stripeCustomerId,
          email: p.email,
          plan,
          quantity: apps,
          successUrl: `${dashboard.origin}/billing?checkout=success`,
          cancelUrl: `${dashboard.origin}/billing`,
        });
        // link the customer now, so subscription webhooks find the org whatever their order
        if (!b.stripeCustomerId) {
          await withOrg(deps.db, scope, (tx) =>
            setOrgBilling(tx, p.orgId, { stripeCustomerId: out.customerId }),
          );
        }
        return { url: out.url };
      });

      app.post("/api/billing/portal", async (req) => {
        const p = await auth(req);
        requireAdmin(p);
        const b = await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) =>
          getOrgBilling(tx, p.orgId, new Date(deps.now())),
        );
        if (!b.stripeCustomerId)
          throw new ApiError(
            "state_conflict",
            "There is no billing account yet; choose a plan first.",
          );
        return billing.provider.createPortal({
          customerId: b.stripeCustomerId,
          returnUrl: `${dashboard.origin}/billing`,
        });
      });
    }
  }

  if (!billing) return;
  // the signature covers the raw body: parse in an own scope without the JSON parser
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    scope.post("/webhooks/stripe", async (req, reply) => {
      const raw = req.body as Buffer;
      const sig = req.headers["stripe-signature"];
      if (
        !verifyStripeSignature(
          raw,
          typeof sig === "string" ? sig : undefined,
          billing.webhookSecret,
          Math.floor(deps.now() / 1000),
        )
      ) {
        throw new ApiError("forbidden", "invalid signature");
      }
      let parsed: ReturnType<typeof parseStripeEvent>;
      try {
        parsed = parseStripeEvent(JSON.parse(raw.toString("utf8")), billing.prices);
      } catch {
        throw new ApiError("validation_failed", "unexpected Stripe event shape");
      }
      const fresh = await withSystem(deps.db, (tx) =>
        system.claimWebhookDelivery(tx, `stripe:${parsed.id}`, "stripe"),
      );
      if (!fresh) return reply.status(200).send({ duplicate: true });
      await applyBillingUpdate(deps, parsed.update);
      return reply.status(200).send({ ok: true });
    });
  });
}

/** Applies a verified Stripe update to the org it belongs to. */
async function applyBillingUpdate(
  deps: ApiDeps,
  u: ReturnType<typeof parseStripeEvent>["update"],
): Promise<void> {
  if (u.kind === "ignored") return;
  const byCustomer = await withSystem(deps.db, (tx) =>
    system.orgIdByStripeCustomer(tx, u.customerId),
  );
  // checkout and subscription metadata name the org; only trust it for a customer not yet linked
  const hint =
    u.kind === "checkout_completed" ? u.orgId : u.kind === "subscription" ? u.orgIdHint : null;
  const orgId =
    byCustomer ??
    (hint && !(await withSystem(deps.db, (tx) => system.orgHasStripeCustomer(tx, hint)))
      ? hint
      : null);
  if (!orgId) return; // not ours (or a customer from another environment)
  await withOrg(deps.db, { orgId }, async (tx) => {
    if (u.kind === "checkout_completed") {
      await setOrgBilling(tx, orgId, {
        stripeCustomerId: u.customerId,
        ...(u.subscriptionId ? { stripeSubscriptionId: u.subscriptionId } : {}),
      });
    } else if (u.kind === "subscription") {
      await setOrgBilling(tx, orgId, {
        stripeCustomerId: u.customerId,
        ...(u.plan ? { plan: u.plan } : {}),
        status: u.status,
        stripeSubscriptionId: u.status === "canceled" ? null : u.subscriptionId,
        currentPeriodStart: u.status === "canceled" ? null : u.periodStart,
        currentPeriodEnd: u.status === "canceled" ? null : u.periodEnd,
      });
    } else {
      await setOrgBilling(tx, orgId, { status: u.paid ? "active" : "past_due" });
    }
  });
}
