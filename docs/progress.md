# Progress

Source of truth for where the build is. Updated after every task. After a context reset,
re-read `CLAUDE.md`, this file and the current milestone in `docs/12-roadmap.md`.

## Status
- **Current milestone:** none — roadmap M0–M7 built; final report `docs/build-log/FINAL.md`
- **Direction (2026-12-09):** open-source portfolio project, MIT, self-hosted by default,
  zero-account demo (ADR-0033).
- **In progress:** — (open-source release prep done: `docs/build-log/OPEN-SOURCE.md`)
- **Not done (need real accounts, never called while building):**
  M0.3 green on main (GitHub remote) · M2.5 npm publish · M4.3/M4.7/M4.8 live agent session,
  PR on a test repo, full loop with a real GitHub App · M4.9 live true-fix rate (one eval
  run). Setup: `docs/self-hosting.md`.

## Done
| Task | Commit | Notes |
|------|--------|-------|
| M0.1 | e6f7031 | monorepo scaffold |
| M0.2 | 2709ce2, 57ba899 | shared contracts; redaction ADR-0003 |
| M0.3 | b1e3eca | CI workflow; local run OK; pending remote |
| M0.4 | 93165d2 | vulnerable-express + exploits + e2e |
| M0.5 | 4bc63b5 | ADR-0001 |
| M1.1 | b6cadac | register entry, CJS+ESM hooks, kill switch |
| M1.2 | beb2e61 | http(s) emit → ALS context; route from req |
| M1.3 | 0136d3f | input extraction, variants, limits |
| M1.4 | 2715e82 | pg + mysql lexers, totality/linear-time properties |
| M1.5 | 8f7149f | SQL detector, corpora (1150+ attack, 5700 benign), ADR-0004 |
| M1.6 | 004cab8 | pg/mysql2 sinks, fail-open, conventions; 38 real-DB integration tests; ADR-0005 |
| M1.7 | 5e8fe6b | stack capture, app-frame filter, source-mapped TS lines |
| M1.8 | 455ef87 | decision logic, local-only stderr, blocked error, expressErrorHandler; e2e 19/19 |
| M1.9 | 43951b1 | bench harness; budgets met (ADR-0006) |
| M2.1 | 6c7f186 | shell lexer+detector, child_process sinks, corpora, e2e /convert blocked; ADR-0007 |
| M2.2 | 72f63d4 | path detector, fs/fs.promises/streams sinks, corpora, e2e /files blocked, static bench ratio 1.01; ADR-0008 |
| M2.3 | 3505ce7 | SSRF detector, http/https/fetch, dns+net connect guard, rebinding test, e2e /preview blocked; ADR-0009 |
| M2.4 | 4cf99a7 | compat matrix 28/28 on Node 22+24 (CJS/ESM × Express 4/5); CI jobs |
| M2.5 | 1005ff0 | publish-ready SDK 0.1.0-beta.0, pack:verify (quickstart 403 in ~5s), release workflow; not published (ADR-0010) |
| M3.1 | 0527e93 | packages/db: schema, migrations, RLS (app_rls role), event store + projections, repos; 43 integration tests |
| M3.2 | 234e3fe | Fastify API: token auth, signed heartbeat config + ETag, gzip events ingest with re-redaction; packages/jobs; 11 int + 15 unit tests |
| M3.3 | b92f71e | SDK reporter + heartbeat poller + Ed25519 verification + config cache; e2e: instance/detections in DB, cloud down OK; ADR-0011 |
| M3.4 | f1c004c | apps/worker grouper (open/record/reopen/ineffective/suppress, auto-shield VP, config bump), pg-boss wiring; e2e attack→blocked ≤70s |
| M3.5 | df01a05 | Better Auth (GitHub; password only in dev/tests), personal org at sign-up, dashboard API (apps/envs/tokens/incidents/actions), CSRF origin check, RLS-scoped; ADR-0012 |
| M3.6 | e1820c0 | Next.js dashboard: apps, overview, setup+tokens, incidents list/detail+timeline+actions, login; runtime /api proxy; e2e renders real data; ADR-0013 |
| M3.7 | 8346bf6 | notify job: Resend email (no SDK dep), plain-language templates without payloads, 1/hour/incident debounce, opt-out |
| M3.8 | c4682bc | Dockerfile + Fly configs + deploy runbook (nothing deployed), Sentry scrubbed, admin kill switch (fresh session, audited); e2e SDK off ≤60s; ADR-0014 |
| M4.1 | d65bb71 | packages/github (no merge op), install flow with spoof-proof callback, signed webhooks + idempotency, PR merged/closed, uninstall; dashboard connect; ADR-0015 |
| M4.2 | b13a615 | agents/ fixer+verifier+fix-env for ant apply (dry-run by default), pinned-version config, file validation tests; nothing applied |
| M4.3 | f4b9914 | FixRunner interface, ManagedAgentsRunner (pinned versions, budget, outcome, read-only repo, deny asks, reconnect/backlog drain, outputs, retention delete), FakeFixRunner; live run pending credentials; ADR-0016 |
| M4.4 | 1b7e301 | job bundle: project/runner detection, incident.json with defused untrusted markers, playbooks, outcome+rubric, verify.sh per runner (snapshots, bash -n) |
| M4.5 | 18bd8f3 | strict diff parser/applier (git round-trip + property tests), validatePatch with all docs/07 checks, 25 adversarial cases; ADR-0017 |
| M4.6 | 06f7515 | verdict logic (codes cross-checked with logs, baseline subset rule, per-runner failing-test parsing); verify.sh executed for real on a temp repo |
| M4.7 | 8f63db9 | PR creation (head or deployed-SHA fallback, 7-section body, labels, sanitized agent text, no merge) + fix.start pipeline steps 1-10 with domain events; happy-path integration test |
| M4.8 | 31371b2 | fix.verify-deploy via compare API, quiet-check resolves + lifts virtual patch, regression reopens, retention deletes agent sessions after 7 days; full loop e2e locally (staging run pending real accounts) |
| M4.9 | 83e9372 | eval harness on the production attempt code (runFixAttempt), 20-case dataset with hidden graders + reference fixes, metrics + gate, live CLI + repo push script; found and fixed a comment-swap validation bypass; live true-fix rate pending credentials; ADR-0018 |
| M4.10 | b3b400c | every failure path tested with the fake runner (rejection→retry with reason→needs_human, refusal, budget, crash, verifier error, cannot_fix, bad report, quota, timeout, manual retries, paused); fix_outputs (30 d) + suggestion API + needs_human dashboard card; ADR-0019 |
| M5.1 | 4cf7cb4 | onboarding PR: planner (start-script flag / entry import / manual), job + API (admin, one per app, 409 state_conflict) + dashboard button; e2e: planned start script → heartbeat in ~1.5 s; no lockfile changes (ADR-0020); eval payloads made inert (ADR-0018 amendment) |
| M5.2 | 2762e5d | plans in shared; packages/billing (provider interface, Stripe SDK impl, fake, own webhook verification, setup CLI); /api/billing + checkout + portal + /webhooks/stripe; 402 plan_limit for apps/retention/Slack; DbFixQuota; retention capped by plan; dashboard billing page; ADR-0021 |
| M5.3 | bdc26c1 | MonthlyReport contract; buildMonthlyReport replays events as of month end; monthly_reports snapshots (RLS) via reports.monthly; API JSON + PDF (own PDF writer, packages/reports); dashboard report page; numbers checked against raw SQL; RLS catalog guard test; ADR-0022 |
| M5.4 | 748e388 | public /docs in the dashboard (quickstart, detection, privacy, FAQ) from typed content using real constants; test parses docs/09 commitments + subprocessors; e2e: docs public; RETENTION in shared; ADR-0023 |
| M5.5 | 3d659b1 | settings page; recorded auto-fix consent required for any fix (API 422/409, worker skip); maxConcurrentFixes defers; Slack on Team (hooks.slack.com only, own debounce); block-mode banner; e2e: modes, allowlist add/remove, detector off reach a running SDK ≤ 61 s; ADR-0024 |
| M5.6 | 426f05e | docs/security-checklist.md maps every docs/09 item; nonce CSP (proxy.ts) replaces unsafe-inline; API runs its own SDK in block mode (e2e: real dist/server.js ingests every exploit, no self-detections); token-mint audit; instance retention 30 d; cookie flags tested; CodeQL/Renovate/audit in CI; security.txt; rotation runbook; open: reproducible SDK build, account deletion; ADR-0025 |
| M5.7 | f1f3d25 | public landing page (plans from PLAN_LIMITS, redirect when signed in); launch runbook with go/no-go list; the launch itself is the founder's (pending external) |
| M6.1 | 0ba4ca0 | Fastify 4/5 via fastify.initialization diagnostics channel (no patching); Next App Router bodies via Request body readers; waitUntil flush; compat Node 22/24 × CJS/ESM × Express 4/5 × Fastify 4/5 (56) + real next build/start (7); fixed fail-open gap in http emit; docs updated; ADR-0026 |
| M6.2 | 80854a6 | SDK probe verification (HMAC, monitor for probes, probe_seen once); probe keys in signed config for opted-in staging; handshake via ingest; runner (target SSRF checks + IP pinning, plan, 5 rps/5000 cap, report); weekly + deploy scheduling; settings UI; 'found before attackers did' copy; e2e on real app + unverified target; fixed fix.start queue options; ADR-0027 |
| M6.3 | b0c3c9c | nosql_injection detector (operator objects by reference/canonical JSON, $where text), mongodb Collection sink (Mongoose covered), 32 attack/100+ benign vectors + properties, real mongod integration incl. fail-open; tolerant mode records; config signature over raw config; ADR-0028 |
| M6.4 | 4c2f755 | prompt_injection detector, monitor-only by construction (SDK clamp, settings refuse block, UI); hooks Anthropic Messages/Beta + OpenAI chat/responses; 33 attacks/120 benign + properties; real client libraries vs local mock; playbook; cloud classifier deferred; ADR-0029 |
| M6.5 | f58d800 | argv op for execFile/spawn without shell; ARG_INJECTION (shell_injection) when request values become options or the program; MONITOR_ONLY_REASONS clamp; 33 attacks/108 benign + running-SDK test; ADR-0030 |
| M6.6 | fbbf29b | Slack app: OAuth install (Team, token AES-GCM at rest), account linking with signed tokens, signed interactivity (ignore / retry fix through shared incident actions, consent enforced), Block Kit messages from the worker; dashboard card + link page; ADR-0031 |
| M7 | (this commit) | scope decided in ADR-0032: deterministic Docker verification runner (VERIFY_RUNNER=docker, real container test) + wrapper fuzz harness (launch criterion; 30 s in CI, 24 h command); self_hosted env, Python SDK, GitLab, SOC 2 deferred with reasons |

## Reports
- [M0](reports/M0.md)
- [M1](reports/M1.md)
- [M2](reports/M2.md)
- [M3](reports/M3.md)
