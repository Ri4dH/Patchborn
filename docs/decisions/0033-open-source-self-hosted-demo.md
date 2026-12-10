# ADR-0033: Open source, self-hosted by default, and a zero-account demo

- Status: accepted
- Date: 2026-12-09

## Context
Patchborn was designed as a hosted product with Free/Pro/Team plans (docs/02, ADR-0021). The
maintainer changed direction: it becomes a public MIT-licensed open-source project. Visitors
should be able to try the whole loop in one command, without GitHub, Anthropic or Stripe
accounts.

## Decision
1. **Licence:** MIT for the whole repository (root `LICENSE`, `"license": "MIT"` in every
   package).
2. **Self-hosted by default:** `BILLING_ENABLED` (API + worker), default `false`. When off,
   `limitsFor()` returns `SELF_HOSTED_LIMITS` (unlimited apps and fix PRs, 90-day retention,
   Slack, reports, self-attack) and Stripe routes are not mounted. The billing code stays, as
   an optional module for hosted setups.
3. **Demo mode:** `DEMO_MODE=true` (API, worker, dashboard), used only by
   `docker-compose.yml`:
   - API: generates throwaway secrets and a config-signing key at boot, signs up a demo
     user (public credentials in `DEMO_LOGIN`), creates the example app with block mode,
     auto-fix and consent, and writes a fresh SDK token to a shared volume.
   - Worker: `DemoFixRunner` + `DemoGitHubApp`. The real fix pipeline runs (bundle, patch
     safety checks against the example app's real files, verdict, PR record); only the agent
     is replaced by **recorded fixes** (`apps/worker/demo/fixes`), and GitHub by the example
     app's source mounted read-only. The PR URL uses a `demo://` scheme and is never linked.
   - Dashboard: one-click "Open the demo" sign-in; every recorded fix carries the label
     "Recorded demo fix — no AI agent ran".
   - Recorded fixes are reproducible: `pnpm demo:check-fixes` checks that each replay test
     fails on the vulnerable code and passes with the patch.
4. **Business material** (pricing, plan tiers on the landing page, launch runbook, go-live
   and trademark checklists, compliance roadmap) is removed. The design docs keep their
   engineering content; the build log keeps the historical record.

## Consequences
- A demo instance is insecure by design (public login, generated secrets, vulnerable app):
  every port is bound to 127.0.0.1 and the docs say never to expose it. `DEMO_MODE` also
  allows password sign-in with `NODE_ENV=production`, which is otherwise refused.
- Plan-limit tests now pass `billingEnabled: true` explicitly; self-hosted behavior has its
  own tests.
- Real AI fixes need the setup in `docs/self-hosting.md`.
