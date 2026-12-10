# 12 — Roadmap and Task Breakdown

Built with a coding agent (Claude Code) from these design docs. Durations are estimates. Each
milestone ends with a demoable state; the build log is in `docs/build-log/`. Do tasks in order; each task lists acceptance criteria (AC).

---

## M0 — Foundations (week 1)

| ID | Task | AC |
|----|------|----|
| M0.1 | Monorepo scaffold: pnpm, Turborepo, TS strict, Biome, Vitest, tsup | `pnpm build/test/lint` succeed on empty packages |
| M0.2 | `packages/shared`: brand constants, enums, Zod schemas from `docs/10`, `canonical-json`, `fingerprint`, `redact` | Unit tests for fingerprint stability, canonical JSON, redaction rules |
| M0.3 | CI workflow (lint, build, unit) | Green on main |
| M0.4 | `examples/vulnerable-express` with routes from `docs/11` + docker-compose (pg, mysql) | Exploit scripts succeed against unprotected app |
| M0.5 | ADR folder + ADR-0001 "Stack and monorepo" | File exists |

## M1 — SDK core + SQL injection (weeks 2–3)

| ID | Task | AC |
|----|------|----|
| M1.1 | `register` entry: CJS + ESM hooks, kill switch, `syncBuiltinESMExports` | Loads in CJS and ESM sample apps on Node 22/24 |
| M1.2 | Request context: patch `http(s).Server.prototype.emit`, ALS context, lazy inputs | Context available inside async DB call in Express |
| M1.3 | Input extraction + flattening + decoded variants + limits | Unit tests incl. limits and nested JSON |
| M1.4 | Postgres lexer + MySQL lexer | Property tests (totality, linear time) pass |
| M1.5 | SQL detector | All SQL vectors in `docs/05` + corpora pass; precision/recall properties pass |
| M1.6 | `pg` + `mysql2` sink wrappers with fail-open + calling conventions | Fail-open tests; integration with real DBs |
| M1.7 | Stack capture + app-frame filtering + source maps | Frame points at TS source line in example app |
| M1.8 | Decision logic, local-only mode (stderr), `PatchbornBlockedError`, `expressErrorHandler` | E2E: SQLi routes detected (monitor) / blocked 403 (block) |
| M1.9 | Benchmarks harness | Budgets in `docs/04` met for SQL |

**Demo:** run the vulnerable app with the SDK in block mode; exploits fail with a clear log line.

## M2 — Remaining detectors (weeks 4–5)

| ID | Task | AC |
|----|------|----|
| M2.1 | POSIX shell lexer + shell detector + `child_process` wrappers | Vectors + corpora pass; e2e `/convert` blocked |
| M2.2 | Path detector + `fs`/`fs/promises` wrappers (sync, callback, promise, streams) | Vectors pass; e2e `/files` blocked; no measurable overhead on static file serving (bench) |
| M2.3 | SSRF detector + `http/https/fetch` wrappers + dns/net connect-time guard | Vectors pass incl. DNS rebinding test (local DNS stub); e2e `/preview` blocked |
| M2.4 | Compatibility matrix in CI | All combinations green |
| M2.5 | Publish `@patchborn/node@0.x` to npm (private beta tag) with provenance | Installable; README quickstart works in < 5 min |

## M3 — Cloud MVP (weeks 6–8)

| ID | Task | AC |
|----|------|----|
| M3.1 | `packages/db`: Drizzle schema, migrations, RLS policies, event store | RLS cross-tenant tests pass; append with version conflict → 409 |
| M3.2 | API: SDK token auth, `/v1/sdk/heartbeat` (signed config, ETag), `/v1/sdk/events` (validate, redact, insert) | SDK in example app shows instance + detections in DB |
| M3.3 | SDK reporter + config poller + signature verification | Unit + integration tests; cloud down → app unaffected |
| M3.4 | Grouper job: fingerprints → incidents, auto-shield virtual patch, config bump | New attack → incident + virtual patch in ≤ 70 s end-to-end |
| M3.5 | Auth (Better Auth + GitHub), orgs, apps, environments, tokens | Sign-up to token in < 2 min |
| M3.6 | Dashboard: overview, setup page, incidents list + detail with timeline | Usable by a non-security developer (5-person hallway test) |
| M3.7 | Notifications: email (Resend) with debounce | One email per new incident; no spam on repeated attacks |
| M3.8 | Deploy staging + production (Fly, Neon), Sentry, global kill switch | Kill switch turns SDKs off within 60 s |

**Demo:** sign up, install, attack, see incident + email, virtual patch blocks it.

## M4 — Fix agent (weeks 9–11)

| ID | Task | AC |
|----|------|----|
| M4.1 | GitHub App: install flow, installation ↔ app linking, webhooks | Repo connected from dashboard; webhook signature tests |
| M4.2 | `agents/` definitions (fixer, verifier, environment) synced with `ant apply`; IDs in config | `ant apply` idempotent; agent versions pinned |
| M4.3 | `FixRunner` interface + `ManagedAgentsRunner` (session create with repo resource, bundle files, budget, outcome; event drain; output download) | Runs against `examples/` repo on GitHub and produces `fix.patch` + `report.json` |
| M4.4 | Job bundle builder (incident.json, playbooks, verify.sh per test runner) | Snapshot tests for each runner |
| M4.5 | Patch validation (all checks in `docs/07`) | Unit tests per rule incl. adversarial patches |
| M4.6 | Verification flow + verdict logic | Fails when test doesn't fail before fix; passes on real fixes |
| M4.7 | PR creation (branch, commit, body template, labels) | PR on test repo matches template; never auto-merge |
| M4.8 | Lifecycle: merged webhook, deploy detection (compare API), quiet-period resolver, virtual patch lift, reopen | State-machine tests; full-loop e2e on staging passes |
| M4.9 | Fix-agent eval harness + first 20-repo dataset | Report: true-fix rate, cost, duration; target ≥ 60% before launch |
| M4.10 | Retries, refusals, budget handling, `needs_human` UX | Each failure path covered by a test with fake runner |

**Demo:** attack the example app → PR with fix + replay test appears in < 30 min →
merge → deploy → incident resolves, virtual patch lifts.

## M5 — Launch readiness (weeks 12–13)

| ID | Task | AC |
|----|------|----|
| M5.1 | "Install it for me" onboarding PR | PR adds dependency + register import + docs; app reports within minutes of deploy |
| M5.2 | Stripe billing: plans, per-app subscription, fix quota metering, customer portal | Plan limits enforced in API/worker |
| M5.3 | Monthly report (web + PDF) | Generated for test org; numbers match DB |
| M5.4 | Docs site: quickstart, how detection works, privacy commitments, FAQ | Reviewed against `docs/09` commitments |
| M5.5 | Settings: modes, auto-shield, auto-fix opt-in consent, allowlists, Slack | All settings change SDK behavior within 60 s |
| M5.6 | Security hardening pass (`docs/09` checklist), Patchborn protects its own API | Checklist complete; pen-test of own app with self-attack later |
| M5.7 | Public release prep (open source) | — |

## M6 — Expansion (weeks 14–20)

| ID | Task |
|----|------|
| M6.1 | Fastify adapter; Next.js App Router (Node runtime) adapter with `waitUntil` flush |
| M6.2 | Self-attack on staging (`docs/08`) incl. ownership handshake |
| M6.3 | MongoDB NoSQL-injection detector |
| M6.4 | Prompt-injection monitoring for `@anthropic-ai/sdk` / `openai` calls (monitor-only) |
| M6.5 | Argument-injection heuristics for `execFile`/`spawn` (monitor-only) |
| M6.6 | Slack app (interactive: ignore / retry fix from Slack) |

## M7 — Later
Deterministic self-hosted verification runner; Managed Agents `self_hosted` environment for
customers needing code to stay in their cloud; Python SDK (FastAPI/Django); GitLab; SOC 2.

---

## Production-readiness criteria (not met yet; see README §Status)
- [ ] 0 known fail-open violations; fuzzing of all wrappers for 24h without host crash
- [ ] Benchmarks within budget on the compat matrix
- [ ] Benign corpus precision 100%; attack corpus recall 100% for supported classes
- [ ] Fix-agent true-fix rate ≥ 60% on eval set; 0 adversarial failures
- [ ] RLS cross-tenant tests green; secrets in KMS; webhook signatures verified
- [ ] Kill switch tested in production
- [ ] Data-handling notes published for operators (docs/09)
