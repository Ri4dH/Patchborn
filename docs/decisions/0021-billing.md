# ADR-0021: Billing with Stripe

- Status: accepted
- Date: 2026-12-08

## Context
M5.2 asks for plans, per-app subscriptions, fix quota metering and the customer portal,
using Stripe Billing (stack), without calling Stripe while building.

## Decision
- `packages/billing` holds a `BillingProvider` interface (checkout, portal, quantity), a
  Stripe implementation on the official `stripe` SDK 23.3.0 (API `2026-11-18`; billing
  periods are read from subscription items), and a fake for tests. Webhook signatures are
  verified by our own code: HMAC-SHA256 over `t.rawBody`, a 5-minute replay window and
  constant-time compare. It is tested without the SDK. Events are deduplicated through
  `webhook_deliveries`.
- Plan limits live in `packages/shared/src/plans.ts` (docs/02 table), used by API, worker
  and dashboard. Interpretations:
  - Free "1 fix PR/month (trial)": 1 PR per calendar month per org.
  - Pro: billed per app (subscription quantity = app count, synced when an app is created),
    20 fix PRs per app per subscription period.
  - Team: 1 seat, up to 20 apps, 100 PRs pooled.
- Enforcement: `402 plan_limit` (new code, docs/10 + shared) for another app, longer
  retention or Slack. The fix quota → `quota_exceeded` → `needs_human` with an upgrade hint.
  The retention job uses the shorter of settings and plan. The SDK never sees the plan:
  protection continues on `past_due` and after cancellation (docs/02).
- Org resolution for webhooks: by Stripe customer id. The customer is linked when checkout is
  created, so event order does not matter. An org id in metadata is trusted only for an
  org that has no customer yet.
- Plan changes for paying customers go through the Stripe portal. Checkout is only for
  orgs without an active subscription.
- Prices are not in the docs and are a business decision. `stripe:setup` requires them as
  arguments, dry run by default.

## Consequences
- If the quantity sync fails when an app is created, it is logged and not retried. A
  nightly reconcile can be added if it shows up in practice.
