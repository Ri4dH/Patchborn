# Self-hosting Patchborn (real mode)

The demo (`docker compose up`) needs no accounts: it runs with `DEMO_MODE=true` and recorded
fixes. This guide is for **real mode**: your own apps, AI-written fixes, and pull requests on
your GitHub repositories.

> Patchborn is experimental and not production-hardened (README §Status). Run it on
> infrastructure you control, and read `docs/09-security-and-privacy.md` first.

Self-hosted installs have **no plan limits**: everything is unlocked while
`BILLING_ENABLED=false` (the default, ADR-0033). Every variable is listed in `.env.example`.

## 1. Database and services
- Postgres 16. Set `DATABASE_URL`; run migrations with `pnpm db:migrate` (or
  `node /db/dist/migrate-cli.js` in the API image).
- Build the images: `docker build --target api|worker|dashboard .` (or run from source with
  `pnpm build`, then `node apps/api/dist/server.js` etc.). Fly.io configs are in
  `deploy/fly`, with a walkthrough in `docs/runbooks/deploy.md`.
- Put the dashboard and API behind TLS. The dashboard proxies `/api/*` to `API_URL`.

## 2. Secrets
- `IP_SALT_SECRET`, `BETTER_AUTH_SECRET`: `openssl rand -hex 32` each.
- Config signing: `node scripts/gen-config-key.mjs`. The private key → `CONFIG_SIGNING_KEY`
  (+ `CONFIG_SIGNING_KID`). Give apps the public key as `PATCHBORN_CONFIG_PUBLIC_KEY=kid:base64`
  (honored for any non-default endpoint), or embed it in your SDK build via
  `CONFIG_PUBLIC_KEYS`.
- Never set `DEMO_MODE=true` or `AUTH_ALLOW_PASSWORD=true` on a reachable instance.

## 3. Sign-in (GitHub OAuth app)
- Callback: `<DASHBOARD_ORIGIN>/api/auth/callback/github` → `GITHUB_CLIENT_ID`,
  `GITHUB_CLIENT_SECRET`.

## 4. Connect your app
1. Sign in, create an app, copy the SDK token.
2. In your app: `npm install @patchborn/node`, then start it with
   `PATCHBORN_TOKEN=… PATCHBORN_ENDPOINT=https://<your-api> node --import @patchborn/node/register server.js`.
3. Detections show up in the dashboard. Start in `monitor` mode, then switch detectors to
   `block` in the app settings.

## 5. AI fix pull requests (optional)
**GitHub App** (repository access; the worker opens PRs, the agent never holds write
credentials):
- Permissions: Contents read & write, Pull requests read & write, Issues write (labels),
  Metadata read. Events: Pull request. Webhook `<api>/webhooks/github`; setup URL
  `<dashboard>/github/callback`.
- → `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG`, `GITHUB_WEBHOOK_SECRET`,
  `GITHUB_STATE_SECRET` (≥ 32 chars).

**Anthropic** (fix agent, Claude Managed Agents; worker only):
- Sign in with `ant auth login`, or set `ANTHROPIC_API_KEY` for the worker.
- `scripts/agents-apply.sh` (dry run), then `scripts/agents-apply.sh --yes`, then
  `node scripts/agents-env.mjs` → `FIXER_AGENT_ID/VERSION`, `VERIFIER_AGENT_ID/VERSION`,
  `FIX_ENVIRONMENT_ID`. Budgets: `FIX_BUDGET_USD` (default 4), `VERIFY_BUDGET_USD` (1).
- Optional: `VERIFY_RUNNER=docker` runs verification in a locked-down local container
  instead of a verifier session, **only on a dedicated VM without cloud credentials**
  (ADR-0032).
- In the dashboard: connect the repository, enable auto-fix and accept the code-processing
  consent.

**Measure before you trust it:** the eval harness (`tests/fix-eval`,
`docs/runbooks/fix-eval.md`) runs the agent against seeded vulnerable repos. It spends
money; set `PATCHBORN_LIVE_AGENT_TESTS=1` to run it.

## 6. Optional integrations
- **Email** (Resend): `RESEND_API_KEY`, `EMAIL_FROM`. Without them emails are logged.
- **Errors** (Sentry): `SENTRY_DSN`; request data is scrubbed.
- **Slack app**: scopes `chat:write`, `incoming-webhook`; redirect
  `<api>/slack/oauth/callback`; interactivity `<api>/webhooks/slack/interactions` →
  `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`, `SLACK_TOKEN_KEY`
  (`openssl rand -base64 32`, same in API and worker), `SLACK_STATE_SECRET`,
  `API_PUBLIC_URL`. Without it, per-app incoming webhooks still work.
- **Self-attack** (staging probes, docs/08): `PROBE_KEY_SECRET`, same in API and worker.
- **Kill switch**: put your user id in `PLATFORM_ADMIN_USER_IDS`.
- **Billing** (only for a hosted, multi-tenant setup): `BILLING_ENABLED=true` plus
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM`
  (`pnpm --filter @patchborn/billing stripe:setup`). This turns plan limits on.

## 7. Checks before you rely on it
- Full loop with the example app: attack → PR → merge → deploy → resolved.
- Kill switch drill: blocking stops within 60 s.
- `FUZZ_SECONDS=86400 pnpm --filter @patchborn/node fuzz` (long wrapper fuzz).
- Pin the `Dockerfile` base image by digest.
