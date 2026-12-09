import type { BillingProvider } from "./types.js";

/** In-memory BillingProvider for tests (docs/11 §Mocks). */
export class FakeBillingProvider implements BillingProvider {
  readonly checkouts: Parameters<BillingProvider["createCheckout"]>[0][] = [];
  readonly portals: { customerId: string; returnUrl: string }[] = [];
  readonly quantities: { subscriptionId: string; quantity: number }[] = [];
  private seq = 0;

  async createCheckout(i: Parameters<BillingProvider["createCheckout"]>[0]) {
    this.checkouts.push(i);
    const customerId = i.customerId ?? `cus_fake_${++this.seq}`;
    return { url: `https://checkout.stripe.test/c/${this.checkouts.length}`, customerId };
  }

  async createPortal(i: { customerId: string; returnUrl: string }) {
    this.portals.push(i);
    return { url: `https://billing.stripe.test/p/${i.customerId}` };
  }

  async setQuantity(subscriptionId: string, quantity: number) {
    this.quantities.push({ subscriptionId, quantity });
  }
}
