# Patchborn — Instructions for Coding Agents

> **Name: Patchborn**, an open-source project (MIT). Keep the name, npm scope (`@patchborn`),
> domain (`patchborn.io`, a placeholder), env prefix (`PATCHBORN_`) and token prefix
> (`pb_live_` / `pb_test_`) in one constant file (`packages/shared/src/brand.ts`); never
> hard-code them elsewhere.

## What you are building

Patchborn is an experimental, open-source **self-defending application security system**
for Node.js web apps:

1. A one-line **SDK** runs inside the app, detects attacks at the exact
   dangerous call (SQL query, shell command, file read, outbound request) and blocks them.
2. A **cloud platform** collects detections, groups them into incidents, and shows them
   in a dashboard.
3. A **fix agent** (Claude via Anthropic Managed Agents) turns each real incident into a
   **verified pull request**: code fix + regression test that replays the real attack.
4. **Virtual patches** keep the vulnerable code path blocked until the fix is merged and
   deployed, then lift automatically.

The loop — **attack → block → fix PR → verify → lift block** — is the point. Everything
else supports it. Self-hosted installs have no plan limits; billing is an optional module
(`BILLING_ENABLED`, off by default).

## Read the docs in this order

| # | File | Read when |
|---|------|-----------|
| 1 | `docs/01-vision.md` | Always, first. Principles are binding. |
| 2 | `docs/02-product-spec.md` | Before any user-facing work |
| 3 | `docs/03-architecture.md` | Always. Repo layout and stack live here. |
| 4 | `docs/04-sdk-node.md` | Working on `packages/sdk-node` |
| 5 | `docs/05-detection-engine.md` | Working on detectors / lexers |
| 6 | `docs/06-cloud-platform.md` | Working on `apps/api`, `apps/dashboard`, DB |
| 7 | `docs/07-fix-agent.md` | Working on `apps/worker` fix pipeline |
| 8 | `docs/08-self-attack.md` | Milestone 6 only |
| 9 | `docs/09-security-and-privacy.md` | Always before touching auth, tokens, data, agent |
| 10 | `docs/10-contracts.md` | Any cross-package type, event or API shape |
| 11 | `docs/11-testing-strategy.md` | Before writing tests |
| 12 | `docs/12-roadmap.md` | To pick the next task; contains acceptance criteria |

The docs are the source of truth. If code and docs disagree, fix whichever is wrong and
record the decision as an ADR in `docs/decisions/NNNN-title.md` (short: context, decision,
consequences).

## Non-negotiable invariants

Breaking any of these is a bug, even if tests pass.

1. **SDK fails open.** Any internal SDK error must call the original function unchanged.
   The SDK must never crash, hang, or slow the host app beyond the performance budget
   (`docs/04-sdk-node.md` §Performance).
2. **SDK runtime dependencies:** only `require-in-the-middle` and `import-in-the-middle`.
   No others without an ADR.
3. **Never send raw request bodies, full headers, cookies, or secrets** to the cloud.
   Only the matched input snippet (redacted, ≤256 chars) — see `docs/09`.
4. **Cloud → SDK config is declarative data only** (modes, allowlists, virtual patches),
   signed with Ed25519. The SDK never evaluates code from the network.
5. **Never auto-merge.** The fix agent opens PRs; a human merges.
6. **The fix agent never holds GitHub write credentials.** It outputs a patch file; the
   worker validates it and opens the PR with the GitHub App.
7. **Every DB query is tenant-scoped** (`org_id`) and Postgres RLS is enabled on tenant
   tables.
8. **State changes to incidents, fixes and virtual patches are event-sourced**
   (append to `domain_events`, then project). See `docs/06`.
9. **Attack payloads are untrusted data.** When they reach an LLM they are delimited,
   truncated and labeled as attacker-controlled (`docs/07` §Prompt-injection defense).

## Stack (do not change without an ADR)

TypeScript (strict) everywhere · Node.js 22 and 24 LTS · pnpm workspaces + Turborepo ·
Vitest · Biome (lint+format) · tsup (SDK build) · Zod (runtime validation at every boundary) ·
Fastify (API) · PostgreSQL 16 + Drizzle ORM · pg-boss (jobs) · Next.js App Router +
Tailwind + shadcn/ui (dashboard) · Better Auth (GitHub OAuth) · Stripe Billing ·
GitHub App (Octokit) · Anthropic TypeScript SDK `@anthropic-ai/sdk` (Managed Agents, beta).

## Claude / Anthropic integration rules

- Default model: `claude-opus-5-5` with `output_config.effort` set **explicitly**
  (its default is `medium`; the fix agent uses `high`). Model IDs come from env vars,
  never hard-coded in more than one place.
- Thinking on Opus 5.5 cannot be disabled; do not send `thinking: {type: "disabled"}`
  or `budget_tokens` (both 400). Forced `tool_choice` (`any`/`tool`) also 400s — use
  `auto` + `strict: true` tools or structured outputs.
- Always check `stop_reason` (handle `refusal`) before reading content.
- **Do not guess SDK method names.** When implementing the Anthropic integration, load the
  `claude-api` skill (or the official docs) and follow it. Managed Agents setup files live in
  `agents/` and are synced with `ant apply`; never call `agents.create()` in a hot path.

## Commands

```bash
pnpm install
pnpm build            # turbo build all packages
pnpm test             # vitest, all packages
pnpm test:integration # needs Docker (testcontainers: postgres, mysql)
pnpm bench            # SDK overhead benchmarks (must stay within budget)
pnpm lint             # biome check
pnpm db:migrate       # drizzle migrations against $DATABASE_URL
pnpm dev              # api + worker + dashboard + examples/vulnerable-express
```

## Conventions

- Files < 500 lines; split by responsibility.
- Public functions/types get TSDoc. Exported APIs use typed interfaces from
  `packages/shared` — never `any`.
- Validate all external input with Zod at the boundary (HTTP, webhooks, SDK events,
  agent outputs, config).
- Errors: typed error classes; never swallow silently except the SDK fail-open path
  (which must increment an internal error counter).
- Tests: London-school (mock collaborators) for services; real lexers/detectors are tested
  with test vectors, never mocked. See `docs/11`.
- Commits: conventional commits (`feat(sdk): ...`). One logical change per commit.
- No secrets in code or fixtures. `.env.example` lists every variable.

## Definition of done (every task)

- [ ] Acceptance criteria in `docs/12-roadmap.md` met
- [ ] Unit tests + relevant integration tests pass; new code has tests
- [ ] `pnpm lint` and `pnpm build` clean
- [ ] SDK changes: `pnpm bench` within budget; fail-open test added for new wrappers
- [ ] Contracts changed? `docs/10-contracts.md` and `packages/shared` updated together
- [ ] Security-relevant? Checked against `docs/09`
