# Contributing to Patchborn

Thanks for your interest! Patchborn is an experimental open-source project. Bug reports,
detector test vectors, docs fixes and new detectors are all welcome.

## Setup

Requirements: Node.js 22.18+ or 24.11+, pnpm 11 (`corepack enable`), Docker (for integration
tests and the demo).

```bash
git clone https://github.com/<you>/patchborn && cd patchborn
pnpm install
pnpm build
pnpm test              # unit tests, all packages
```

Try the whole loop locally: `docker compose up -d --wait`, then `pnpm demo:attack` (see README).
That pulls the prebuilt images. To run the demo with **your changes**, build from your checkout:
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build --wait`.

## Tests

| Command | What | Needs |
|---------|------|-------|
| `pnpm test` | Unit tests (Vitest) | — |
| `pnpm test:integration` | Postgres/MySQL/MongoDB via testcontainers | Docker |
| `pnpm --filter compat test` | Node 22/24 × CJS/ESM × Express/Fastify/Next | — |
| `pnpm --filter e2e test` | Full loop with fakes | Docker |
| `pnpm bench` | SDK overhead; must stay within budget (docs/04 §Performance) | — |
| `pnpm --filter @patchborn/node fuzz` | Fail-open fuzz of every sink wrapper | — |
| `pnpm lint` | Biome + brand check | — |
| `pnpm demo:check-fixes` | Recorded demo fixes still verify | — |

Tests that call paid APIs (Anthropic, GitHub) only run with `PATCHBORN_LIVE_AGENT_TESTS=1`.
They never run in CI.

How tests are written (`docs/11-testing-strategy.md`): services are tested London-style with
mocked collaborators. Lexers and detectors are **never mocked**: they are tested with real
test vectors.

## The rules that matter

Read `CLAUDE.md` § Non-negotiable invariants. The most important ones:

1. **The SDK fails open.** Any internal error must call the original function unchanged and
   increment the internal error counter. Every new wrapper needs a fail-open test.
2. **The SDK's only runtime dependencies** are `require-in-the-middle` and
   `import-in-the-middle`.
3. **No request bodies, cookies, full headers or secrets leave the app.** Only the redacted
   matched snippet (≤ 256 chars).
4. **Every tenant query is scoped by `org_id`**, with Postgres RLS on.
5. **Contracts change together:** `docs/10-contracts.md` and `packages/shared`.

The design docs in `docs/` are the source of truth. If you change a decision, add a short ADR
in `docs/decisions/NNNN-title.md` (context, decision, consequences).

## Adding a detector

Detectors live in `packages/sdk-node/src/detectors/`. Each one is a pure function from
`(operation, user inputs)` to a `DetectionResult | null`: no I/O, a time budget, and no
throwing (docs/05).

1. **Contract:** add the id to `DETECTOR_IDS` in `packages/shared/src/enums.ts`, plus copy
   in `apps/dashboard/lib/copy.ts`. Update `docs/10-contracts.md`.
2. **Test vectors first:** add attack and benign corpora under `tests/corpora/<class>/` and
   a `<class>-corpora.test.ts`. Benign precision must be 100%: an apostrophe in a name is
   not an attack.
3. **Detector:** `src/detectors/<class>.ts`. The core idea (docs/05) is that a detection
   means *user input changed the structure of the operation* (tokens, path segments, host).
   Matching a substring is not enough.
4. **Sink:** wrap the dangerous call in `src/sinks/` with the shared sink wrapper
   (`sink.ts`), so fail-open and the time budget come for free. Add a fail-open test and add
   the wrapper to the fuzz harness.
5. **Bench:** `pnpm bench` must stay within budget.
6. **Example + exploit (optional):** a vulnerable route in `examples/vulnerable-express` and
   an exploit in `tests/e2e/exploits/catalog.ts`.

## Pull requests

- Conventional commits (`feat(sdk): …`, `fix(api): …`), one logical change per commit.
- `pnpm lint`, `pnpm build` and `pnpm test` pass.
- Security-relevant changes: check them against `docs/09-security-and-privacy.md`.
- Never commit secrets, `.env` files or real tokens, including in fixtures.

## Versioning and public API (`@patchborn/node`)

The SDK follows [semver](https://semver.org). From 1.0, these are the public API, and
breaking them needs a major version:

- **Exports:** `patchborn` (`setUser`, `withInput`, `expressErrorHandler`, `shutdown`,
  `status`), `PatchbornBlockedError`, `isPatchbornBlockedError`, `BLOCKED_CODE`,
  `SDK_VERSION` and the exported types; the `@patchborn/node/register` entry point.
- **Environment variables:** every `PATCHBORN_*` variable in the SDK README, their meaning
  and defaults.
- **Behaviour:** fail-open, the `403 {"error":"blocked","requestId"}` response of the error
  handler, and what each mode does.

Not public: anything under `dist/` other than the entry points, detection reasons and
internal counters' exact values, and event fields sent to your own instance (versioned with
the platform).

Detectors may flag **more** in a minor version (new bypass vectors, new sinks). Because that
can surface new detections, minor releases say so in the CHANGELOG; run new versions in
`monitor` first. A detector never changes `monitor` to `block` on its own.

Deprecations: a deprecated API keeps working for at least one minor version, logs one
warning on stderr, and is listed in the CHANGELOG.

## Security issues

Please do **not** open a public issue. See [SECURITY.md](SECURITY.md).
