/**
 * One-time Stripe setup (founder runs it with their own key; never in CI):
 * creates the Pro (per app) and Team products with monthly prices, and the webhook
 * endpoint, then prints the env variables to set. Dry run unless --yes.
 *
 *   STRIPE_SECRET_KEY=sk_test_… pnpm --filter @patchborn/billing stripe:setup -- \
 *     --pro-cents <price per app per month> --team-cents <price per month> \
 *     --webhook-url https://api.<domain>/webhooks/stripe [--currency usd] [--yes]
 *
 * Prices are a business decision, so there are no defaults.
 */
import { parseArgs } from "node:util";
import { BRAND } from "@patchborn/shared";
import Stripe from "stripe";

const { values } = parseArgs({
  options: {
    "pro-cents": { type: "string" },
    "team-cents": { type: "string" },
    "webhook-url": { type: "string" },
    currency: { type: "string", default: "usd" },
    yes: { type: "boolean", default: false },
  },
});
const cents = (v: string | undefined, name: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) {
    console.error(`--${name} must be a positive integer (cents)`);
    process.exit(2);
  }
  return n;
};
const pro = cents(values["pro-cents"], "pro-cents");
const team = cents(values["team-cents"], "team-cents");
const webhookUrl = values["webhook-url"];
if (!webhookUrl?.startsWith("https://")) {
  console.error("--webhook-url must be the public https URL of /webhooks/stripe");
  process.exit(2);
}
const EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
] as const;
const plan = [
  `product "${BRAND.name} Pro" with a monthly per-app price of ${pro} ${values.currency} cents`,
  `product "${BRAND.name} Team" with a monthly price of ${team} ${values.currency} cents`,
  `webhook endpoint ${webhookUrl} for ${EVENTS.join(", ")}`,
];
if (!values.yes) {
  console.log(`Dry run. Would create:\n- ${plan.join("\n- ")}\nRe-run with --yes.`);
  process.exit(0);
}
const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.error("set STRIPE_SECRET_KEY (use a test-mode key first)");
  process.exit(2);
}
const stripe = new Stripe(key);
const price = async (name: string, amount: number, lookup: string) => {
  const product = await stripe.products.create({ name });
  return stripe.prices.create({
    product: product.id,
    unit_amount: amount,
    currency: values.currency as string,
    recurring: { interval: "month" },
    lookup_key: lookup,
  });
};
const proPrice = await price(`${BRAND.name} Pro`, pro, "pro_per_app_monthly");
const teamPrice = await price(`${BRAND.name} Team`, team, "team_monthly");
const endpoint = await stripe.webhookEndpoints.create({
  url: webhookUrl,
  enabled_events: [...EVENTS],
});
console.log(
  `STRIPE_PRICE_PRO=${proPrice.id}\nSTRIPE_PRICE_TEAM=${teamPrice.id}\nSTRIPE_WEBHOOK_SECRET=${endpoint.secret ?? "(see dashboard)"}`,
);
