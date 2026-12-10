# Progress

Source of truth for where the build is. Updated after every task. After a context reset,
re-read `CLAUDE.md`, this file and the current milestone in `docs/12-roadmap.md`.

## Status
- **Current milestone:** none — roadmap M0–M7 built; final report `docs/build-log/FINAL.md`
- **Direction (2026-12-09):** open-source portfolio project, MIT, self-hosted by default,
  zero-account demo (ADR-0033).
- **In progress:** open-source release prep (licence, demo, README, community files, CI,
  security pass).
- **Not done (need real accounts, never called while building):**
  M0.3 green on main (GitHub remote) · M2.5 npm publish · M4.3/M4.7/M4.8 live agent session,
  PR on a test repo, full loop with a real GitHub App · M4.9 live true-fix rate (one eval
  run). Setup: `docs/self-hosting.md`.

## Done
| Task | Commit | Notes |
|------|--------|-------|
| M0.1 | 422b54d | monorepo scaffold |
| M0.2 | e8340fe, 2c01004 | shared contracts; redaction ADR-0003 |
| M0.3 | 41e2d82 | CI workflow; local run OK; pending remote |
| M0.4 | 43a4ba1 | vulnerable-express + exploits + e2e |
| M0.5 | 0f0a260 | ADR-0001 |
| M1.1 | 5b07b0e | register entry, CJS+ESM hooks, kill switch |
| M1.2 | 81c5b6c | http(s) emit → ALS context; route from req |
| M1.3 | a0f5395 | input extraction, variants, limits |
| M1.4 | 6a08caf | pg + mysql lexers, totality/linear-time properties |
| M1.5 | 5e97993 | SQL detector, corpora (1150+ attack, 5700 benign), ADR-0004 |
| M1.6 | a10909d | pg/mysql2 sinks, fail-open, conventions; 38 real-DB integration tests; ADR-0005 |
| M1.7 | 4a9c4bb | stack capture, app-frame filter, source-mapped TS lines |
| M1.8 | 50a61b9 | decision logic, local-only stderr, blocked error, expressErrorHandler; e2e 19/19 |
| M1.9 | 926a444 | bench harness; budgets met (ADR-0006) |
| M2.1 | 1029942 | shell lexer+detector, child_process sinks, corpora, e2e /convert blocked; ADR-0007 |
| M2.2 | e698f84 | path detector, fs/fs.promises/streams sinks, corpora, e2e /files blocked, static bench ratio 1.01; ADR-0008 |
| M2.3 | 742bece | SSRF detector, http/https/fetch, dns+net connect guard, rebinding test, e2e /preview blocked; ADR-0009 |
| M2.4 | b06a4b1 | compat matrix 28/28 on Node 22+24 (CJS/ESM × Express 4/5); CI jobs |
| M2.5 | 42a3f1e | publish-ready SDK 0.1.0-beta.0, pack:verify (quickstart 403 in ~5s), release workflow; not published (ADR-0010) |
| M3.1 | 81334a6 | packages/db: schema, migrations, RLS (app_rls role), event store + projections, repos; 43 integration tests |
| M3.2 | 2f9d504 | Fastify API: token auth, signed heartbeat config + ETag, gzip events ingest with re-redaction; packages/jobs; 11 int + 15 unit tests |
| M3.3 | 000a325 | SDK reporter + heartbeat poller + Ed25519 verification + config cache; e2e: instance/detections in DB, cloud down OK; ADR-0011 |
| M3.4 | b79e8c8 | apps/worker grouper (open/record/reopen/ineffective/suppress, auto-shield VP, config bump), pg-boss wiring; e2e attack→blocked ≤70s |
| M3.5 | de8efa3 | Better Auth (GitHub; password only in dev/tests), personal org at sign-up, dashboard API (apps/envs/tokens/incidents/actions), CSRF origin check, RLS-scoped; ADR-0012 |
| M3.6 | de6daba | Next.js dashboard: apps, overview, setup+tokens, incidents list/detail+timeline+actions, login; runtime /api proxy; e2e renders real data; ADR-0013 |
| M3.7 | 850a972 | notify job: Resend email (no SDK dep), plain-language templates without payloads, 1/hour/incident debounce, opt-out |
| M3.8 | d5e1ca6 | Dockerfile + Fly configs + deploy runbook (nothing deployed), Sentry scrubbed, admin kill switch (fresh session, audited); e2e SDK off ≤60s; ADR-0014 |
| M4.1 | c402ba2 | packages/github (no merge op), install flow with spoof-proof callback, signed webhooks + idempotency, PR merged/closed, uninstall; dashboard connect; ADR-0015 |
| M4.2 | fef9f07 | agents/ fixer+verifier+fix-env for ant apply (dry-run by default), pinned-version config, file validation tests; nothing applied |
| M4.3 | c5b1e66 | FixRunner interface, ManagedAgentsRunner (pinned versions, budget, outcome, read-only repo, deny asks, reconnect/backlog drain, outputs, retention delete), FakeFixRunner; live run pending credentials; ADR-0016 |
| M4.4 | 36aca10 | job bundle: project/runner detection, incident.json with defused untrusted markers, playbooks, outcome+rubric, verify.sh per runner (snapshots, bash -n) |
| M4.5 | a40a179 | strict diff parser/applier (git round-trip + property tests), validatePatch with all docs/07 checks, 25 adversarial cases; ADR-0017 |
| M4.6 | 243e9cf | verdict logic (codes cross-checked with logs, baseline subset rule, per-runner failing-test parsing); verify.sh executed for real on a temp repo |
| M4.7 | a962ab5 | PR creation (head or deployed-SHA fallback, 7-section body, labels, sanitized agent text, no merge) + fix.start pipeline steps 1-10 with domain events; happy-path integration test |
| M4.8 | 9eff9de | fix.verify-deploy via compare API, quiet-check resolves + lifts virtual patch, regression reopens, retention deletes agent sessions after 7 days; full loop e2e locally (staging run pending real accounts) |
| M4.9 | 904b532 | eval harness on the production attempt code (runFixAttempt), 20-case dataset with hidden graders + reference fixes, metrics + gate, live CLI + repo push script; found and fixed a comment-swap validation bypass; live true-fix rate pending credentials; ADR-0018 |
| M4.10 | 47edaa5 | every failure path tested with the fake runner (rejection→retry with reason→needs_human, refusal, budget, crash, verifier error, cannot_fix, bad report, quota, timeout, manual retries, paused); fix_outputs (30 d) + suggestion API + needs_human dashboard card; ADR-0019 |
| M5.1 | 896eed1 | onboarding PR: planner (start-script flag / entry import / manual), job + API (admin, one per app, 409 state_conflict) + dashboard button; e2e: planned start script → heartbeat in ~1.5 s; no lockfile changes (ADR-0020); eval payloads made inert (ADR-0018 amendment) |
| M5.2 | 259cedd | plans in shared; packages/billing (provider interface, Stripe SDK impl, fake, own webhook verification, setup CLI); /api/billing + checkout + portal + /webhooks/stripe; 402 plan_limit for apps/retention/Slack; DbFixQuota; retention capped by plan; dashboard billing page; ADR-0021 |
| M5.3 | 8558483 | MonthlyReport contract; buildMonthlyReport replays events as of month end; monthly_reports snapshots (RLS) via reports.monthly; API JSON + PDF (own PDF writer, packages/reports); dashboard report page; numbers checked against raw SQL; RLS catalog guard test; ADR-0022 |
| M5.4 | 34c457c | public /docs in the dashboard (quickstart, detection, privacy, FAQ) from typed content using real constants; test parses docs/09 commitments + subprocessors; e2e: docs public; RETENTION in shared; ADR-0023 |
| M5.5 | 54e9790 | settings page; recorded auto-fix consent required for any fix (API 422/409, worker skip); maxConcurrentFixes defers; Slack on Team (hooks.slack.com only, own debounce); block-mode banner; e2e: modes, allowlist add/remove, detector off reach a running SDK ≤ 61 s; ADR-0024 |
| M5.6 | 1ee13f5 | docs/security-checklist.md maps every docs/09 item; nonce CSP (proxy.ts) replaces unsafe-inline; API runs its own SDK in block mode (e2e: real dist/server.js ingests every exploit, no self-detections); token-mint audit; instance retention 30 d; cookie flags tested; CodeQL/Renovate/audit in CI; security.txt; rotation runbook; open: reproducible SDK build, account deletion; ADR-0025 |
| M5.7 | ce85649 | public landing page (plans from PLAN_LIMITS, redirect when signed in); launch runbook with go/no-go list; the launch itself is the founder's (pending external) |
| M6.1 | f541f6e | Fastify 4/5 via fastify.initialization diagnostics channel (no patching); Next App Router bodies via Request body readers; waitUntil flush; compat Node 22/24 × CJS/ESM × Express 4/5 × Fastify 4/5 (56) + real next build/start (7); fixed fail-open gap in http emit; docs updated; ADR-0026 |
| M6.2 | 4eac82e | SDK probe verification (HMAC, monitor for probes, probe_seen once); probe keys in signed config for opted-in staging; handshake via ingest; runner (target SSRF checks + IP pinning, plan, 5 rps/5000 cap, report); weekly + deploy scheduling; settings UI; 'found before attackers did' copy; e2e on real app + unverified target; fixed fix.start queue options; ADR-0027 |
| M6.3 | 1bb384e | nosql_injection detector (operator objects by reference/canonical JSON, $where text), mongodb Collection sink (Mongoose covered), 32 attack/100+ benign vectors + properties, real mongod integration incl. fail-open; tolerant mode records; config signature over raw config; ADR-0028 |
| M6.4 | e5d952f | prompt_injection detector, monitor-only by construction (SDK clamp, settings refuse block, UI); hooks Anthropic Messages/Beta + OpenAI chat/responses; 33 attacks/120 benign + properties; real client libraries vs local mock; playbook; cloud classifier deferred; ADR-0029 |
| M6.5 | 244185d | argv op for execFile/spawn without shell; ARG_INJECTION (shell_injection) when request values become options or the program; MONITOR_ONLY_REASONS clamp; 33 attacks/108 benign + running-SDK test; ADR-0030 |
| M6.6 | 2644c25 | Slack app: OAuth install (Team, token AES-GCM at rest), account linking with signed tokens, signed interactivity (ignore / retry fix through shared incident actions, consent enforced), Block Kit messages from the worker; dashboard card + link page; ADR-0031 |
| M7 | (this commit) | scope decided in ADR-0032: deterministic Docker verification runner (VERIFY_RUNNER=docker, real container test) + wrapper fuzz harness (launch criterion; 30 s in CI, 24 h command); self_hosted env, Python SDK, GitLab, SOC 2 deferred with reasons |

## Reports
- [M0](reports/M0.md)
- [M1](reports/M1.md)
- [M2](reports/M2.md)
- [M3](reports/M3.md)
