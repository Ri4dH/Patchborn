import Stripe from "stripe";
import type { BillingProvider, PriceIds } from "./types.js";

/** Stripe Billing (docs/06). Never constructed in tests; the API key comes from env. */
export class StripeBillingProvider implements BillingProvider {
  private readonly stripe: Stripe;
  private readonly prices: PriceIds;

  constructor(secretKey: string, prices: PriceIds) {
    this.stripe = new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 20_000 });
    this.prices = prices;
  }

  async createCheckout(
    i: Parameters<BillingProvider["createCheckout"]>[0],
  ): Promise<{ url: string; customerId: string }> {
    const customerId =
      i.customerId ??
      (
        await this.stripe.customers.create({
          email: i.email,
          name: i.orgName,
          metadata: { orgId: i.orgId },
        })
      ).id;
    const session = await this.stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      client_reference_id: i.orgId,
      line_items: [
        { price: this.prices[i.plan], quantity: i.plan === "pro" ? Math.max(1, i.quantity) : 1 },
      ],
      subscription_data: { metadata: { orgId: i.orgId } },
      success_url: i.successUrl,
      cancel_url: i.cancelUrl,
    });
    if (!session.url) throw new Error("Stripe returned a checkout session without a URL");
    return { url: session.url, customerId };
  }

  async createPortal(i: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const s = await this.stripe.billingPortal.sessions.create({
      customer: i.customerId,
      return_url: i.returnUrl,
    });
    return { url: s.url };
  }

  async setQuantity(subscriptionId: string, quantity: number): Promise<void> {
    const sub = await this.stripe.subscriptions.retrieve(subscriptionId);
    const item = sub.items.data.find((it) => it.price.id === this.prices.pro);
    if (!item) return; // not a per-app (Pro) subscription
    await this.stripe.subscriptions.update(subscriptionId, {
      items: [{ id: item.id, quantity: Math.max(1, quantity) }],
      proration_behavior: "create_prorations",
    });
  }
}
