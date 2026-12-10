# Patchborn — final build report (M0–M7)

> Written at the end of the build, before the open-source direction (ADR-0033).

Date: 2026-12-09. Milestone reports: `docs/build-log/M0.md` … `M6.md`. Progress:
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

## Running it yourself
The original go-live checklist was replaced by `docs/self-hosting.md` when the project became
open source (ADR-0033): it keeps the technical steps (database, keys, GitHub App, Anthropic,
optional Slack and Stripe) and drops the business ones.
