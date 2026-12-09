import type { Plan } from "@patchborn/shared";

export type PaidPlan = Exclude<Plan, "free">;

/** Stripe price ids per paid plan (env STRIPE_PRICE_PRO / STRIPE_PRICE_TEAM). */
export interface PriceIds {
  pro: string;
  team: string;
}

/** Billing operations the platform needs; Stripe in production, a fake in tests. */
export interface BillingProvider {
  /** Hosted checkout for subscribing an org; creates the customer when it has none. */
  createCheckout(i: {
    orgId: string;
    orgName: string;
    customerId: string | null;
    email: string;
    plan: PaidPlan;
    /** Pro is billed per app: quantity = number of apps. */
    quantity: number;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string; customerId: string }>;
  /** Customer portal (payment method, invoices, cancel). */
  createPortal(i: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Per-app billing: set the Pro subscription's quantity to the app count. */
  setQuantity(subscriptionId: string, quantity: number): Promise<void>;
}
