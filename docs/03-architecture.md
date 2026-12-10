# 03 — Architecture

## System overview

```
┌──────────────────────── Customer infrastructure ────────────────────────┐
│  Customer Node.js app                                                   │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │ @patchborn/node SDK                                                │  │
│  │  sources (http/express) ─► request context (AsyncLocalStorage)    │  │
│  │  sinks (pg, mysql2, child_process, fs, http/fetch, dns/net)       │  │
│  │  detectors (sql, shell, path, ssrf) ─► block / allow               │  │
│  │  reporter (batched, gzip) ─────┐   config poller (signed) ◄──┐    │  │
│  └────────────────────────────────┼─────────────────────────────┼────┘  │
└───────────────────────────────────┼─────────────────────────────┼───────┘
                                    │ HTTPS                       │
┌───────────────────────────────────▼─────────────────────────────┴───────┐
│ Patchborn cloud                                                         │
│  apps/api (Fastify)                                                    │
│   ├─ /v1/sdk/events, /v1/sdk/heartbeat   (SDK token auth)              │
│   ├─ /api/*                              (session auth, dashboard)     │
│   └─ /webhooks/github, /webhooks/stripe                               │
│  PostgreSQL: domain_events (event store) + projections + detections   │
│  pg-boss queues ─► apps/worker                                         │
│   ├─ incident grouping / notifications                                 │
│   ├─ fix pipeline ──► Anthropic Managed Agents (fixer + verifier)      │
│   ├─ GitHub App: branches, PRs, deployment checks                      │
│   └─ reports, retention jobs                                           │
│  apps/dashboard (Next.js)                                              │
└────────────────────────────────────────────────────────────────────────┘
```

## Monorepo layout

```
patchborn/
├── CLAUDE.md
├── docs/                         # this design (source of truth) + decisions/ (ADRs)
├── agents/                       # Managed Agents config files, synced with `ant apply`
│   ├── fixer/agent.md
│   ├── verifier/agent.md
│   └── environments/fix-env.yaml
├── packages/
│   ├── shared/                   # @patchborn/shared: types, zod schemas, brand constants
│   ├── sdk-node/                 # @patchborn/node: the SDK (published)
│   │   └── src/
│   │       ├── register.ts       # entry: CJS + ESM hook registration
│   │       ├── agent.ts          # singleton: config, reporter, lifecycle
│   │       ├── context/          # AsyncLocalStorage request context
│   │       ├── sources/          # http-server, express, fastify, next
│   │       ├── sinks/            # pg, mysql2, child-process, fs, outbound-http, dns-net
│   │       ├── detectors/        # sql, shell, path-traversal, ssrf
│   │       ├── lexers/           # sql-postgres, sql-mysql, posix-shell
│   │       ├── inputs/           # extract + flatten user input
│   │       ├── stack/            # stack capture, app-frame filtering, source maps
│   │       ├── reporter/         # batching, transport, backoff
│   │       ├── config/           # poller, signature verification, defaults
│   │       └── util/             # fail-open wrapper, ip ranges, redaction
│   ├── testing/                  # @patchborn/testing: recorder for replay tests (published)
│   └── db/                       # drizzle schema, migrations, RLS policies
├── apps/
│   ├── api/                      # Fastify HTTP server
│   ├── worker/                   # pg-boss consumers, fix pipeline, GitHub, reports
│   └── dashboard/                # Next.js App Router
├── examples/
│   └── vulnerable-express/       # deliberately vulnerable app for tests + demos
├── tests/
│   ├── e2e/                      # full loop tests
│   └── corpora/                  # attack + benign payload corpora
└── scripts/                      # dev tooling, seeders, benchmarks
```

## Technology choices and why

| Concern | Choice | Why |
|---------|--------|-----|
| Language | TypeScript strict | One language across SDK, cloud, dashboard |
| Monorepo | pnpm + Turborepo | Fast, simple, good caching |
| SDK hooks | `require-in-the-middle`, `import-in-the-middle` | Battle-tested (OpenTelemetry uses them) for CJS + ESM |
| SDK build | tsup → CJS + ESM, `node22` target | Dual package |
| API | Fastify | Fast, schema-first, low overhead for ingest |
| DB | PostgreSQL 16 + Drizzle | Event store + projections in one DB; RLS for tenancy |
| Jobs | pg-boss | Queue in Postgres — no Redis to operate |
| Dashboard | Next.js + Tailwind + shadcn/ui | Fast to build, good DX |
| Auth | Better Auth, GitHub OAuth | Users are developers on GitHub |
| Billing (optional, off by default) | Stripe Billing | Per-plan limits for hosted setups; self-hosted installs need none |
| Repo integration | GitHub App (Octokit) | Fine-grained, short-lived installation tokens |
| AI | Claude `claude-opus-5-5` via Anthropic Managed Agents | Hosted agent loop + per-session sandbox container; outcomes/rubric grading; session budgets |
| Hosting | Fly.io (api, worker), Vercel or Fly (dashboard), Neon Postgres | Cheap, simple, scales enough |
| Email | Resend | Simple transactional email |
| Errors/obs | Sentry + OpenTelemetry logs | Standard |

## Key data flows

### Detection flow (hot path, in customer process)
1. `node:http` server emits `request` → SDK creates `RequestContext` in AsyncLocalStorage.
2. App code calls a sink (e.g. `pool.query(sql)`).
3. Sink wrapper: get context → collect user inputs lazily → detector checks →
   decision (`allow | detect | block`) using config + virtual patches.
4. If `detect`/`block`: capture stack, build `DetectionEvent`, enqueue to reporter.
5. If `block`: throw `PatchbornBlockedError` (or reject promise) before the original runs.
6. Reporter flushes batches every 10s or 100 events.

### Incident flow (cloud)
1. `/v1/sdk/events` validates, redacts again (defense in depth), inserts `detections`.
2. Grouper job: compute fingerprint → if no open incident: append `IncidentOpened`
   (+ `VirtualPatchActivated` if auto-shield) → else `DetectionRecorded` (aggregated).
3. Projections update `incidents`, `virtual_patches`.
4. Config version bumps → SDKs pick up the new virtual patch on next poll (≤ 60s).
5. If eligible → enqueue `fix.start`.

### Fix flow (cloud + Anthropic) — details in `07-fix-agent.md`
`fix.start` → prepare repo bundle at deployed SHA → Managed Agents **fixer** session with
an outcome rubric → patch + report → **deterministic validation** → **verifier** session
runs fixed script (test fails before, passes after) → GitHub App opens PR → webhooks and
heartbeats drive the rest of the lifecycle.

## Deployment topology

- `api`: 2+ machines behind Fly proxy; stateless.
- `worker`: 1–N machines; pg-boss concurrency per queue; fix jobs concurrency-limited
  (Anthropic rate limits + cost).
- `dashboard`: separate deploy; talks to `api` only (no direct DB access).
- Postgres: Neon with PITR backups; `detections` partitioned monthly.
- Secrets: Fly secrets / environment; Ed25519 config-signing private key in a KMS or
  sealed secret; GitHub App private key likewise.

## Environments

`local` (docker-compose: postgres, mysql for tests) · `staging` (separate Neon branch,
separate GitHub App, test Anthropic workspace) · `production`.

## Cross-cutting rules

- All boundary inputs validated with Zod schemas from `packages/shared`.
- All timestamps UTC ISO-8601; IDs are prefixed ULIDs (`org_…`, `app_…`, `inc_…`, `fix_…`,
  `vp_…`, `det_…`).
- Structured JSON logs with `org_id`, `app_id`, `incident_id` where relevant; never log
  payloads or tokens.
