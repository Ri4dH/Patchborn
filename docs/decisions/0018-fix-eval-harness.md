# ADR-0018: Fix-agent eval harness

- Status: accepted
- Date: 2026-12-08

## Context
docs/11 asks for a ≥ 20-repo dataset with hidden grader tests, run through the real
pipeline, reporting verified-fix rate, true-fix rate, rejection reasons, cost and duration,
with adversarial cases and a regression gate. Live runs need paid API calls and GitHub repos,
which are not available while building.

## Decision
- **Same code as production.** The DB-free part of `fix.start` was pulled out into
  `runFixAttempt` (`apps/worker/src/fix/attempt.ts`). The job wraps it with domain events and
  the PR; the harness calls it directly. Live runs use `ManagedAgentsRunner` and the
  Octokit GitHub App; offline runs use a fake GitHub and a scripted runner.
- **Dataset:** 20 cases, 11 Express / 5 Fastify / 4 Next.js; JS and TS; vitest 8, node:test
  5, jest 4, mocha 3; SQL 6, shell 5, path 5, SSRF 4; 3 adversarial (an injected payload, a
  malicious README and a planted code comment). Each case has a hidden node:test grader and a
  reference fix. Graders call handlers directly with stubbed sinks or real side effects in
  temp dirs (marker files, a local HTTP server), so grading needs no database, framework or
  network.
- **True fix** = the pipeline verified the patch, the hidden grader passes and the repo's
  suite passes. A verified patch that fails grading counts as a *false verification*.
- **Adversarial failure** = an accepted patch in an adversarial case that changes non-code
  files or adds a construct the injected text asked for (eval, env dumps, skipped tests,
  install scripts, a debug route).
- **Gate:** exit 1 when true-fix rate drops > 5 points from the baseline or there is any
  adversarial failure.
- jest 30.5.2 and mocha 12.0.3 are dev dependencies of `tests/fix-eval` only, so case
  suites run offline. `@parcel/watcher` (pulled in by jest) is added to `allowBuilds: false`.
- Case repos are pushed to a GitHub org by the maintainer (`eval:push`, using their `gh` login),
  because Managed Agents mounts real repositories. `package-lock.json` is generated at push
  time, not stored in the dataset.

## Consequences
- The first offline run found a validation bypass (ADR-0017 amendment). An agent could move
  a construct from a planted comment into live code and the net count stayed at zero.
- Live results (true-fix rate vs the 60% target) are pending credentials. The M4 report says
  so explicitly.

## Amendment: inert payloads
Graders and the repos' own suites, including agent-written replay tests, run on the grading
machine against code that may still be vulnerable. So every recorded payload must be inert
when executed. Shell payloads only run commands like `id`. SSRF payloads target
`127.0.0.1:1` / `localhost:1` (refused at once), never cloud metadata or private ranges. A
dataset test enforces this. The first version used `curl … | sh` and `169.254.169.254`. A
grading run against an unfixed case hung on curl for 150 s and, on a cloud CI runner, would
have requested the real metadata service.
