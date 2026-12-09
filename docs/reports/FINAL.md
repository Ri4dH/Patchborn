# Patchborn — final build report (M0–M7)

Date: 2026-12-09. Milestone reports: `docs/reports/M0.md` … `M6.md`. Progress:
`docs/progress.md`. Nothing was published, pushed, deployed or charged.

## What is built

**The loop works end to end locally.** A full-loop e2e runs the real SDK, API, database
and worker, with fake GitHub and a fake agent: attack → blocked + incident + virtual
patch → fix PR with a replay test → merge webhook → redeploy → verifying → quiet period →
resolved, patch lifted.

| Area | Contents |
|------|----------|
| SDK `@patchborn/node` | One-line install (`--import` / first-line import), fail-open everywhere. Detectors: SQL (pg, mysql2), shell, path traversal, SSRF (with connect-time guard), MongoDB NoSQL. Monitor-only: prompt injection (Anthropic/OpenAI tool calls) and argument injection (execFile/spawn). Express 4/5, Fastify 4/5, Next.js App Router; Ed25519-signed declarative config; kill switch; self-attack probe handshake; redaction before anything leaves the process |
| Cloud API | Fastify, Postgres 16 + RLS on every tenant table, event store. SDK ingest/heartbeat, dashboard API, GitHub App + signed webhooks, Stripe billing + signed webhooks, Slack app + signed interactivity, monthly reports (JSON/PDF), self-attack, admin kill switch with audit. Runs its own SDK in block mode |
| Worker | pg-boss jobs: grouping + auto-shield, notifications (email, Slack webhook or app with buttons), fix pipeline (Managed Agents fixer + verifier, or local Docker verification), deterministic patch validation, PR creation (never merges), deploy detection, quiet-period resolution, retention, monthly reports, onboarding PRs, self-attack runner |
| Fix agent | `agents/` definitions for `ant apply`; job bundle with untrusted-data delimiting; strict patch validation (incl. a bypass found and closed by the eval); verdict logic; retries/refusals/budget/needs_human; eval harness with 20 seeded repos and hidden graders |
| Dashboard | Next.js: overview, incidents, setup (tokens, GitHub, install PR), settings (modes, consent, Slack, self-attack), billing, monthly report, public docs and landing page; nonce-based CSP |
| Ops | Dockerfile (api/worker/dashboard), Fly configs, CI (lint, build, unit, fuzz, integration, compat, e2e, bench), CodeQL, Renovate, runbooks (deploy, fix eval, launch, secret rotation), security checklist |

## Test and bench results (local, Docker; final run)

| Suite | Result |
|-------|--------|
| Unit | shared 157, sdk-node 787, worker 110, fix-eval 88, api 14, github 12, slack 10, dashboard 10, billing 9, reports 4, jobs 2: **1,203 passed** |
| Integration (Postgres, MySQL, MongoDB containers) | db 44, api 51, worker 43, sdk-node 44: **182 passed** |
| Compat | Node 24 and 22 × CJS/ESM × Express 4/5 × Fastify 4/5 (56) + Next.js build/start (7): **63 passed** on each Node |
| E2E | **48 passed** (protection, cloud, dashboard, full loop, onboarding, settings ≤ 61 s, self-protection, self-attack) |
| Fuzz | All sink wrappers over recording fakes, 60 s locally (30 s in CI): no foreign errors, no double calls |
| Bench (p99) | Sink miss 1.6 µs (budget 5) · 8 KB match 111 µs (200) · per request 27 µs (1 ms) · static request 2.3 µs · throughput ratio 1.0 · retained heap +1.1 MB |

Open measurement: process RSS rises 37 MB with the SDK loaded, against a 30 MB figure in
docs/04. ADR-0006 budgets retained heap (+1.1 MB) because RSS includes code pages and
allocator slack. Confirm the RSS budget or the ADR before 1.0.

## Decisions (ADRs, `docs/decisions/`)
0001 stack and monorepo · 0002 fingerprint includes method · 0003 redaction heuristics ·
0004 SQL noise filters · 0005 pool-level SQL wrappers · 0006 bench methodology · 0007 shell
word rule · 0008 path normalized match · 0009 SSRF guard · 0010 SDK publishing (MIT; confirm
licence) · 0011 SDK cloud link · 0012 auth topology · 0013 dashboard implementation · 0014
deployment and kill switch · 0015 GitHub App · 0016 Managed Agents runner · 0017 patch
validation (+ comment-swap amendment) · 0018 fix-eval harness (+ inert payloads) · 0019 fix
outputs and retry rules · 0020 onboarding PR (no lockfile changes) · 0021 billing · 0022
monthly report · 0023 docs site · 0024 settings, consent, Slack webhook · 0025 hardening and
self-protection · 0026 Fastify/Next adapters · 0027 self-attack · 0028 NoSQL detector · 0029
prompt-injection monitoring · 0030 argument injection · 0031 Slack app · 0032 M7 scope.

## Deferred on purpose (ADR-0032 and the security checklist)
Managed Agents `self_hosted` environment, Python SDK, GitLab, SOC 2 (process); account
deletion; byte-for-byte reproducible SDK builds; offline prompt-injection classifier;
AI-tailored self-attack placement; NoSQL/prompt-injection cases in the fix-eval dataset.

## Go-live checklist (in order)

Each step lists what to create, where the values go, and the command to run. Run staging
first, then repeat for production.

**1. Business decisions and legal**
- [ ] Prices for Pro (per app per month) and Team (per month). No defaults exist.
- [ ] Privacy policy, terms, DPA template, subprocessor list (Anthropic, Neon, Fly, Stripe,
  Resend, Sentry, GitHub). Publish them, and confirm the SDK licence (MIT, ADR-0010).
- [ ] A security@ mailbox, monitored. `/.well-known/security.txt` already points to it.

**2. Domain**
- [ ] DNS for `app.` (dashboard), `api.` (API). Set `DASHBOARD_ORIGIN`, `API_PUBLIC_URL`.

**3. GitHub (code hosting and CI)**
- [ ] Create the org and repository, and push `main` (you run `git push`).
- [ ] Enable secret scanning + push protection, and branch protection on `main`.
- [ ] Create the `npm-publish` environment with required reviewers.
- [ ] CI green on `main`. This closes M0.3.

**4. Config signing key (before the first SDK release)**
- [ ] `node scripts/gen-config-key.mjs`. The private key → `CONFIG_SIGNING_KEY` (sealed
  secret) and `CONFIG_SIGNING_KID=k1`. The public key → `CONFIG_PUBLIC_KEYS` for the SDK
  release build.

**5. npm**
- [ ] Create the `@patchborn` org, enable 2FA, and add a trusted publisher for
  `release-sdk.yml`.
- [ ] Run the workflow manually and approve it. Check with `npm view @patchborn/node`.
  This closes M2.5.

**6. Database (Neon)**
- [ ] Create the project with `staging` and `production` branches. → `DATABASE_URL`.
  Migrations run as the Fly release command.

**7. Sign-in (GitHub OAuth app)**
- [ ] Callback `https://app.<domain>/api/auth/callback/github`. →
  `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`.
- [ ] Set `BETTER_AUTH_SECRET` (`openssl rand -hex 32`). `AUTH_ALLOW_PASSWORD` stays
  `false`.

**8. GitHub App (repo access, fix PRs)**
- [ ] One App per environment. Permissions: Contents read & write, Pull requests read &
  write, Metadata read. Events: Pull request (installation events are automatic).
- [ ] Webhook `https://api.<domain>/webhooks/github`. Setup URL
  `https://app.<domain>/github/callback`.
- [ ] → `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG`,
  `GITHUB_WEBHOOK_SECRET`, `GITHUB_STATE_SECRET` (≥ 32 chars).

**9. Anthropic (fix agent; worker only)**
- [ ] Sign in to the Console with `ant auth login` (or set `ANTHROPIC_API_KEY`).
- [ ] `scripts/agents-apply.sh` (dry run), then `scripts/agents-apply.sh --yes`, then
  `node scripts/agents-env.mjs`. → `FIXER_AGENT_ID/VERSION`, `VERIFIER_AGENT_ID/VERSION`,
  `FIX_ENVIRONMENT_ID`. Keep `FIX_BUDGET_USD=4`, `VERIFY_BUDGET_USD=1`.
- [ ] Optional: `VERIFY_RUNNER=docker`, only on a dedicated VM without cloud credentials
  (ADR-0032).

**10. Fix-agent eval (go/no-go gate; at most about $100)**
- [ ] Create a GitHub org for eval repos. Run `gh auth login`, then
  `pnpm --filter fix-eval eval:push -- --owner <org> --yes`. Install the App on that org.
- [ ] `PATCHBORN_LIVE_AGENT_TESTS=1 FIX_EVAL_OWNER=<org> FIX_EVAL_INSTALLATION_ID=<id> pnpm --filter fix-eval eval`.
  It needs ≥ 60% true fixes and 0 adversarial failures. Commit the report and keep the JSON
  as the baseline. This closes M4.3 and M4.9.

**11. Stripe (test mode, then live)**
- [ ] `STRIPE_SECRET_KEY=sk_test_… pnpm --filter @patchborn/billing stripe:setup -- --pro-cents <n> --team-cents <n> --webhook-url https://api.<domain>/webhooks/stripe --yes`.
  → `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM`, `STRIPE_WEBHOOK_SECRET`.
- [ ] Enable the customer portal in Stripe.
- [ ] Repeat with the live key for production.

**12. Email (Resend)**
- [ ] Verify the sending domain. → `RESEND_API_KEY`, `EMAIL_FROM`.

**13. Errors (Sentry)**
- [ ] Create projects for api and worker. → `SENTRY_DSN`.

**14. Slack app (Team plan)**
- [ ] Create the app with scopes `chat:write`, `incoming-webhook`. Redirect URL
  `https://api.<domain>/slack/oauth/callback`. Interactivity URL
  `https://api.<domain>/webhooks/slack/interactions`.
- [ ] → `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`,
  `SLACK_TOKEN_KEY` (`openssl rand -base64 32`; same in API and worker),
  `SLACK_STATE_SECRET`.

**15. Remaining secrets**
- [ ] `IP_SALT_SECRET`, and `PROBE_KEY_SECRET` (same in API and worker), each
  `openssl rand -hex 32`.
- [ ] `PLATFORM_ADMIN_USER_IDS`: your user id, after your first sign-in.
- [ ] Optional: an SDK token for Patchborn's own org on the API, for self-protection
  reporting.

**16. Deploy staging (Fly)** — `docs/runbooks/deploy.md`
- [ ] Create the apps `patchborn-{api,worker,dashboard}-staging`.
- [ ] `fly secrets set …` with the variables above (see each `deploy/fly/*.toml` header).
- [ ] `fly deploy -c deploy/fly/api.toml -a patchborn-api-staging`, then worker, then
  dashboard. Check that `curl https://api…/healthz` shows `"selfProtected": true`.
  This closes M3.8.

**17. Staging verification**
- [ ] Full loop on staging with the example app: attack → PR → merge → deploy → resolved.
  This closes M4.7 and M4.8.
- [ ] Kill switch drill: blocking stops within 60 s, then switch back.
- [ ] Hallway test with 5 people (script in `docs/reports/M3.md`). This closes M3.6.
- [ ] `FUZZ_SECONDS=86400 pnpm --filter @patchborn/node fuzz` (24 h launch criterion).

**18. Production and launch**
- [ ] Repeat steps 6–16 for production with live keys, pinning the base image digest in the
  `Dockerfile` (T1).
- [ ] Go/no-go: `docs/runbooks/launch.md`. Then announce.
