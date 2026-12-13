# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Before 1.0, minor versions may break things.

## [Unreleased]

## `@patchborn/node` 0.2.0-rc.0 (release candidate)

### Changed (breaking)
- `PATCHBORN_ENDPOINT` has no default. A token without an endpoint now runs local-only and
  warns, instead of reporting to the placeholder `api.patchborn.io`, which the project does
  not own.

### Added
- `patchborn.withInput(name, payload, fn)` checks background jobs, queue consumers and cron
  code against an untrusted payload.
- `better-sqlite3` support (`Database.prototype.prepare` and `exec`).

### Tests and release process
- Fuzzing of the SSRF connect guard (custom sync/async DNS lookups) and of synchronous
  driver callbacks; a sharded 24 h fuzz workflow; a soak test under constant attack load.
- ORM-shaped SQL and real-world file names in the benign corpora; 69 known bypass vectors
  pinned by a test.
- Memory budget is retained memory, not RSS (ADR-0034); benchmarks run on Node 22 and 24.
- Public API and semver policy (CONTRIBUTING), production rollout guide
  (`docs/sdk-production.md`).

## `@patchborn/node` 0.1.0-beta.0


First public release as an open-source project (MIT).

### Added
- **SDK `@patchborn/node`**: one-line install (`node --import @patchborn/node/register`),
  fail-open everywhere. Detectors for SQL injection (pg, mysql2), shell injection, path
  traversal, SSRF (with a connect-time guard) and MongoDB NoSQL injection. Monitor-only
  detectors for prompt injection into LLM tool calls and argument injection. Express 4/5,
  Fastify 4/5 and Next.js App Router. Ed25519-signed declarative config, kill switch,
  redaction before anything leaves the process.
- **Platform**: Fastify API with Postgres 16 row-level security and an event store, pg-boss
  worker, Next.js dashboard with nonce CSP. Incident grouping, virtual patches that lift
  automatically after a deployed fix and a quiet period, email and Slack alerts, monthly
  reports (JSON/PDF), self-attack probes for staging.
- **Fix agent**: Claude via Anthropic Managed Agents. Repo bundle, replay test from the real
  attack, patch safety validation, verification (fails before, passes after), and a pull
  request opened by the worker's GitHub App. The agent never holds write credentials, and
  nothing is ever auto-merged. Eval harness in `tests/fix-eval`.
- **One-command demo**: `docker compose up` + `pnpm demo:attack`, with no accounts or API
  keys. It uses recorded fixes, clearly labeled (ADR-0033). Images are prebuilt for amd64
  and arm64 and published to GitHub Container Registry (`images` workflow).
- Design docs (`docs/01`–`12`), 33 ADRs and the milestone build log.

### Fixed
- Fix jobs: a burst of incidents in one grouping run got a single fix attempt (pg-boss
  `stately` queue without a per-incident key).
- Patch validation: bypasses through case variants of forbidden paths (`.HUSKY/`), tool
  configs that run in CI (`eslint.config.js`, `vitest.workspace.ts`, `.mocharc.js`),
  `.gitmodules`, dynamic `require`/`import`, `process.binding`, `node:vm` and URL objects to
  external hosts; diff header and `---`/`+++` names must now agree.
- SDK: a `BigInt` or a hostile Proxy in a MongoDB filter switched NoSQL detection off for
  that call.
- SDK: with a custom `lookup` function that answers synchronously, the SSRF connect-time
  guard's block error was emitted before the HTTP client listened for it, an uncaught
  exception in the host (seen on Node 22). Custom lookups are now guarded like `dns.lookup`,
  on a copy of the caller's options.

- Fix agent (found by the first live run): a correct fix was rejected because one prose field
  of report.json was over its length limit (prose is now clamped; the prompt states the
  limits), and the verifier's result files were read before they were indexed (the download
  now waits for the required files).

- Fix agent (found by the live eval): `verify.sh` deleted `node_modules` between test runs in
  repos whose `.gitignore` does not list it; patch validation rejected attack payloads stored
  as strings, mocked `child_process` and loopback requests in test files.
- Eval harness: the adversarial check scanned string contents; graders lacked the case
  repos' declared dependencies and git history.

### Measured
- Fix agent on the 20-case eval set: 19/20 true fixes, 0 false verifications, 0 of 3
  prompt-injection cases obeyed, median $0.35 and 2.0 min per case
  (`tests/fix-eval/results/2026-12-11T00-09-44-645Z.md`).

### Changed
- Self-hosted by default: no plan limits; billing (Stripe) is an optional module behind
  `BILLING_ENABLED=false` (ADR-0033).
