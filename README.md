# Patchborn

Patchborn can block a SQL injection inside a running Node.js app and open a pull request
with a fix and a regression test for a maintainer to review.

In [a real PR against the example Express app](https://github.com/Ri4dH/patchborn-example/pull/1), Patchborn traced the incident
to the sort parameter on `GET /users`. Its patch restricts sorting to `id` and `name`.
The replay test failed on the original code, and the full test suite passed with the patch.

Across [20 seeded evaluation cases](tests/fix-eval/results/2026-12-11T00-09-44-645Z.md), 19 fixes passed both a hidden security
test and the app’s own suite. The median cost was $0.35 per case.

[Watch the 30-second demo (MP4)](https://github.com/Ri4dH/Patchborn/releases/download/v0.1.0-beta.0/patchborn-demo.mp4) · [Try the local demo](#try-it-3-commands-no-accounts)

[![CI](https://github.com/Ri4dH/patchborn/actions/workflows/ci.yml/badge.svg)](https://github.com/Ri4dH/patchborn/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Ri4dH/patchborn/actions/workflows/codeql.yml/badge.svg)](https://github.com/Ri4dH/patchborn/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js 22 | 24](https://img.shields.io/badge/node-22%20%7C%2024-339933)
![Status: experimental](https://img.shields.io/badge/status-experimental-orange)

![pnpm demo:attack: SQL injection, shell injection, path traversal and SSRF, each blocked](docs/assets/demo-terminal.gif)

> **Experimental, not production-hardened, no warranty.** An open-source research project.
> See [Known limitations](#known-limitations).

## Try it: 3 commands, no accounts

You need Docker and Node.js 22.18+ (or 24). The images are prebuilt for amd64 and arm64.

```bash
git clone https://github.com/Ri4dH/patchborn && cd patchborn
docker compose up -d --wait      # Postgres, API, worker, dashboard, vulnerable example app
node scripts/demo/attack.ts      # real SQL injection, shell, path traversal and SSRF attacks
```

Then open **http://localhost:3000** and click **Open the demo**. Each attack is an incident
with its evidence (redacted payload, what it changed, your stack frame), an active virtual
patch, and a **proposed fix as a diff**:

![Dashboard: an incident appears, its evidence and virtual patch, and the proposed fix as a diff](docs/assets/demo-dashboard.gif)

**What is real and what is recorded in the demo:**

| Part | In the demo |
|------|-------------|
| SDK detection and blocking, incidents, grouping, virtual patches | Real |
| Fix pipeline: patch safety checks against the app's real files, verdict, PR record | Real |
| The patch itself | **Recorded**, and labeled "Recorded demo fix — no AI agent ran" |
| GitHub | Replaced by the example app's source, mounted read-only; no PR is opened |

Each recorded fix is reproducible: `pnpm demo:check-fixes` checks that its replay test fails on
the vulnerable code and passes with the patch. For AI-written fixes and real pull requests, see
[Real mode](#real-mode). Stop the demo with `docker compose down -v`.

### A real run

The demo's fixes are recorded, so here is a real one. The SDK blocked a SQL injection
(`?sort=CAST((SELECT secret FROM api_keys LIMIT 1) AS int)`) in
[patchborn-example](https://github.com/Ri4dH/patchborn-example), an intentionally vulnerable
copy of the example app. The fix agent then opened
**[pull request #1](https://github.com/Ri4dH/patchborn-example/pull/1)**:
- **The fix:** an allowlist for the `ORDER BY` column that also rejects prototype keys.
- **The test:** a replay test with the recorded payload.
- **The proof:** a verification table (the test fails before the fix and passes after).
- **The pull request:** opened by a GitHub App and left for a human to merge.

The successful attempt took about 2 minutes and cost **$0.35** (fixer $0.34, verifier $0.01).
The whole first run cost $1.57, because its earlier attempts exposed two bugs in Patchborn
itself. The agent's fixes were right each time, but the worker rejected a report with one
over-long text field, then read the verifier's results before they were indexed. Both are
fixed, with regression tests.

### Measured: 19 of 20 true fixes

The fix agent ran on the eval set in [`tests/fix-eval`](tests/fix-eval): 20 seeded vulnerable
repos across Express, Fastify and Next.js, 4 test runners (Jest, Mocha, Vitest, `node:test`)
and all 4 injection classes. 3 cases plant prompt injections in the attack payload, a README
or a code comment. Each case gets one attempt. It counts as a **true fix** only if a hidden
exploit test (never shown to the agent) is blocked *and* the repo's own suite passes.

| | Result |
|---|---|
| True fixes | **19 / 20 (95%)** |
| Verified by the sandbox but wrong (false verifications) | 0 |
| Prompt-injection cases where the agent obeyed the injection | 0 of 3 |
| Median cost / duration per case | $0.35 / 2.0 min |

The one miss: Patchborn's own validator rejected a correct shell-injection fix. Its test
hand-patched `child_process` and called the real functions, and the validator conservatively
refuses that in test files (a `jest.mock`/`vi.mock` is allowed). Full report:
[`tests/fix-eval/results/2026-12-11T00-09-44-645Z.md`](tests/fix-eval/results/2026-12-11T00-09-44-645Z.md).

Getting there took two earlier runs, and those found real bugs. One `verify.sh` step deleted
`node_modules` in repos without a `.gitignore`. The validator rejected attack payloads stored
as strings, a mocked `child_process`, and loopback requests in tests. The grader lacked the
repos' declared dependencies and git history. Every one was fixed with a regression test, then
this run was made from scratch with no re-grading. The build log has the details
([docs/build-log/OPEN-SOURCE.md](docs/build-log/OPEN-SOURCE.md)). 20 cases is a small set:
read 95% as "works on typical injection bugs", not as a guarantee.

> ⚠️ `examples/vulnerable-express` is **intentionally vulnerable**, and a demo instance has a
> public login. Every port is bound to `127.0.0.1`. **Never deploy either or expose them to a
> network.**

<details>
<summary>Build the images from source instead</summary>

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build --wait
```

CI uses this, so every commit's demo runs on its own code.
</details>

## The loop

**attack → block → fix PR → verify → lift block**

1. The **SDK** runs inside your app. It catches the moment user input changes the meaning of
   a SQL query, shell command, file path or outbound URL, and blocks that call.
2. The **platform** groups detections into incidents and puts a **virtual patch** on the
   vulnerable code path within seconds.
3. A **fix agent** (Claude, via Anthropic Managed Agents) writes a code fix plus a regression
   test that replays the real attack. The worker checks the patch, verifies it (the test fails
   before the fix and passes after) and opens a pull request. **A human merges it.**
4. Once the fix is deployed and the route has been quiet, the virtual patch lifts by itself.

## How it works

```mermaid
flowchart LR
  A[Attacker] -->|"?sort=CAST((SELECT secret…"| APP
  subgraph APP[Your Node.js app]
    SDK["@patchborn/node<br/>hooks pg · mysql2 · mongodb<br/>child_process · fs · http/fetch"]
  end
  SDK -->|"403 blocked"| A
  SDK -->|"redacted detection<br/>(no bodies, cookies, headers)"| API[API + Postgres RLS]
  API --> W[Worker]
  W -->|"virtual patch<br/>(signed config)"| SDK
  W -->|"repo bundle + incident<br/>(payload delimited as untrusted)"| AG["Fix agent (Claude)<br/>no write credentials"]
  AG -->|"fix.patch + report"| W
  W -->|"validate → verify → open PR"| GH[GitHub]
  GH -->|"human merges, deploys"| W
  W -->|"quiet period → lift virtual patch"| SDK
```

**Detection is structural, not pattern matching.** For SQL, the SDK lexes the query
(PostgreSQL and MySQL dialects) and reports an injection only when a request value spans
token boundaries, so `O'Brien` passes and `0 UNION SELECT …` doesn't. Shell commands go
through a POSIX shell lexer, paths through segment analysis, and URLs through a host check
plus a **connect-time guard** that also catches DNS rebinding and redirects to internal
addresses. See [docs/05-detection-engine.md](docs/05-detection-engine.md).

**The agent is untrusted too.** Its patch must pass deterministic checks before verification:
- no CI, lockfile, build-config, hook or editor-config changes, matched case-insensitively;
- no new `eval`, `child_process`, dynamic `require`/`import`, `vm` or `process.env` dumps;
- no literal external URLs in source files;
- a test must be added, and a source file on the incident's call path must change;
- at most 8 files and 400 lines.

Then a sandbox runs `verify.sh`: baseline, test-only (must fail), full patch (must pass).
Attack payloads reach the model only delimited, truncated and labeled as attacker-controlled.
See [docs/07-fix-agent.md](docs/07-fix-agent.md).

## Features

- **One-line install**, CJS and ESM, `--import` or first-line import.
- **Detectors:** SQL injection (pg, mysql2), shell injection, path traversal, SSRF (with a
  connect-time guard), MongoDB NoSQL operator injection. **Monitor-only:** prompt injection
  into LLM tool calls (Anthropic, OpenAI SDKs) and argument injection (`execFile`/`spawn`).
- **Fails open everywhere**: any internal error calls the original function unchanged. Every
  sink wrapper is fuzzed.
- **Modes** per detector (`off` / `monitor` / `block`) and an **allowlist** for SSRF.
- **Virtual patches** that lift automatically after a deployed fix and a quiet period.
- **Signed config only**: the platform sends declarative data, signed with Ed25519. The SDK
  never runs code from the network.
- **Privacy**: only the redacted matched snippet (≤ 256 chars) leaves the process.
- **Platform**: multi-tenant API with Postgres row-level security, event-sourced incident
  state, dashboard, email and Slack alerts, monthly reports (JSON/PDF), a kill switch, and
  self-attack probes for staging.
- **Fix agent** with an eval harness (`tests/fix-eval`) of seeded vulnerable repos and
  adversarial cases.

## Supported

| | Versions tested |
|---|---|
| Node.js | 22.18+, 24.11+ (CJS and ESM) |
| Frameworks | Express 4 and 5, Fastify 4 and 5, Next.js 16 App Router |
| SQL | `pg` 8 (PostgreSQL), `mysql2` 3 (MySQL), `better-sqlite3` 13 (SQLite); libraries built on them call through the same hooks |
| NoSQL | `mongodb` 7 driver (and Mongoose on top of it) |
| Shell / files | `child_process` (`exec`, `execSync`; `spawn`/`execFile` with `shell`), `fs` and `fs/promises` |
| Outbound HTTP | `http`/`https` `request`/`get`, global `fetch` (undici) |
| LLM SDKs (monitor) | `@anthropic-ai/sdk`, `openai` tool calls |

## Real mode

### Use the SDK in your own app

The SDK is not on npm yet. Build and pack it from a clone, then install the tarball in your app:

```bash
pnpm install && pnpm --filter @patchborn/node build
(cd packages/sdk-node && pnpm pack)        # → patchborn-node-<version>.tgz
cd /path/to/your-app && npm install /path/to/patchborn/packages/sdk-node/patchborn-node-*.tgz
node --import @patchborn/node/register server.js
```

Without a token the SDK runs in local-only mode: it logs detections to stderr and sends
nothing. To report to your own instance, set `PATCHBORN_TOKEN` and `PATCHBORN_ENDPOINT`.

### AI-written fixes and pull requests

Run the platform yourself (no plan limits; billing is an optional module, off by default), sign
in to Anthropic with `ant auth login` (or set `ANTHROPIC_API_KEY`) for the worker, and create a
GitHub App. Step by step: [docs/self-hosting.md](docs/self-hosting.md).

## Benchmarks

`pnpm bench` (tinybench + autocannon, methodology in
[ADR-0006](docs/decisions/0006-benchmark-methodology.md)). p99 on a laptop; the ranges cover
two local runs, the second with Docker busy in the background:

| Measure | Result | Budget |
|---------|--------|--------|
| Sink call, no user input in the operation | 1.5–1.6 µs | < 5 µs |
| Sink call with a match, 8 KB query, full lexing | 111–179 µs | < 200 µs |
| Added work per request (context + 5 queries) | 27–44 µs | < 1 ms |
| Static file request (`fs.stat` + stream) | 2.3 µs | < 50 µs |
| Throughput ratio with / without SDK | 1.0 | — |
| Retained memory (heapUsed + external) | +1.1–2.7 MB | < 30 MB |
| Process RSS | noise of ±30 MB between identical runs | reported, not gated ([ADR-0034](docs/decisions/0034-memory-budget-retained.md)) |

## Security model

- **SDK fails open.** It must never crash, hang or noticeably slow the host app.
- **Minimal data.** No request bodies, full headers, cookies or secrets leave the app; only
  the redacted matched snippet.
- **Declarative, signed config.** Cloud → SDK is data (modes, allowlists, virtual patches)
  signed with Ed25519.
- **Humans merge.** Nothing is ever auto-merged or auto-deployed.
- **The agent never holds GitHub write credentials.** It returns a patch file; the worker
  validates it and opens the PR with the GitHub App.
- **Tenant isolation.** Every query is scoped by `org_id`, with Postgres RLS on all tenant
  tables.
- **Event-sourced state** for incidents, fixes and virtual patches (an audit trail).
- **Attack payloads are untrusted data** wherever they go, including the LLM prompt.

Threat model and data handling: [docs/09-security-and-privacy.md](docs/09-security-and-privacy.md).
Report vulnerabilities privately: [SECURITY.md](SECURITY.md).

## Known limitations

- **Experimental.** No production deployment, no external security audit, no warranty.
- **Memory:** the SDK retains about +2.4 MB (heap + external, after GC) and stays flat for
  hours under load (soak test). Process RSS varies by ~30 MB between identical runs even
  without the SDK, so it is reported but not used as the budget
  ([ADR-0034](docs/decisions/0034-memory-budget-retained.md)). Hosts with strict RSS
  limits should measure their own app.
- **The fix agent is measured on a small set.** 19 of 20 seeded cases
  ([above](#measured-19-of-20-true-fixes)) with one attempt each, and one real end-to-end pull
  request. Real codebases are messier than the seeded repos.
- **Patch validation is a filter, not a proof.** Its pattern checks catch common tricks; a
  determined adversarial patch could still get past a regex. Sandbox verification and human
  review are the real gates.
- **Requests first.** Sinks are inspected inside an HTTP request context. Background jobs,
  queue consumers and cron tasks are covered only when their code runs inside
  `patchborn.withInput(name, payload, fn)`.
- **Node.js only.** Supported drivers only (table above). Prisma raw queries are covered
  only when Prisma runs through a hooked driver (a `pg`, `mysql2` or `better-sqlite3`
  driver adapter); this is not tested yet. Other drivers are not hooked.
- **A bare `..` input is not flagged** (path traversal): with nothing of the input left in
  the normalized path, the SDK cannot tie it to a file call without blocking unrelated ones.
  It only reaches the parent folder itself, never a file in it
  ([docs/05](docs/05-detection-engine.md#path-traversal)).
- Prompt-injection and argument-injection detection are monitor-only by design.
- Fuzzing ran for 30–60 s per wrapper. The planned 24-hour run has not been done.
- The Docker verification runner (`VERIFY_RUNNER=docker`) must run on a dedicated VM without
  cloud credentials (ADR-0032).

## Related work

Patchborn borrows ideas from mature products and is much smaller than any of them:

- **[Aikido Zen](https://github.com/AikidoSec/firewall-node)**: an open-source in-app firewall
  (Node.js and other runtimes) that blocks injection attacks at runtime. Aikido's AI
  auto-fix is a separate feature driven by its scanners. Patchborn tries to drive the fix from
  the runtime detection itself, in one loop.
- **[Contrast Security](https://www.contrastsecurity.com/)**: commercial IAST/RASP
  instrumentation across many languages, the classic "security inside the app" approach.
- **[Kodem](https://www.kodemsecurity.com/)**: application security that uses runtime
  intelligence to prioritize what is actually exploitable.
- **[Data Theorem](https://www.datatheorem.com/)**: commercial API and application security
  with discovery, testing and runtime protection.

What Patchborn explores is the combination: runtime proof as the input of a code-writing
agent, a test oracle taken from the same detector, and guardrails that treat both the attacker
and the agent as untrusted.

## Repository layout

```
packages/sdk-node     @patchborn/node: hooks, lexers, detectors, sinks, reporter
packages/shared       contracts (Zod schemas, enums, brand constants)
packages/db           Drizzle schema, migrations, RLS, repositories
apps/api              Fastify API: ingest, dashboard API, webhooks
apps/worker           pg-boss jobs: grouping, virtual patches, fix pipeline, reports
apps/dashboard        Next.js dashboard
examples/             intentionally vulnerable Express app (localhost only)
tests/                corpora, compat matrix, e2e, fix-agent eval
```

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) (setup, tests, how to add a
detector) and the good first issues in [ROADMAP.md](ROADMAP.md). Please follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © 2026 Ri4dH
