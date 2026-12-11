# Open-source release (after M7)

The project changed direction: from a planned hosted product to a public MIT-licensed
open-source project (ADR-0033). This entry records the release preparation.

## Pre-release audit
- **Secrets:** gitleaks 8.30.1 over all history (65 commits at the time) and the working
  tree. One finding in history and two in the tree: fake keys assembled from fragments in
  `packages/shared/test/redact.test.ts` (redaction tests), now allowlisted in
  `.gitleaks.toml`. Other tree hits were Next.js build caches in ignored `.next/`
  directories, which are never committed. No history rewrite was needed.
- **Personal data:** no real names, e-mail addresses, absolute home paths or
  machine-specific details in the tree or history. Commits use a GitHub no-reply address.
- **Env files:** only `.env.example` (empty values) is tracked; `.env*` is ignored.

## Changes
- MIT licence everywhere; self-hosted by default (`BILLING_ENABLED=false`).
- Business material removed: pricing and plan tiers, launch runbook, go-live and trademark
  checklists, compliance roadmap. docs/01 rewritten as a project vision. `docs/reports` →
  `docs/build-log`. `docs/self-hosting.md` replaces the go-live checklist.
- One-command demo: `docker compose up` + `pnpm demo:attack` with recorded, labeled fixes
  (`DEMO_MODE`), a smoke test (`scripts/demo/smoke.mjs`) and a CI job. Tested from a fresh
  clone in a clean directory.
- README with recordings, community files, CI that needs no secrets (secret scan, demo
  job, release gated by a repository variable).

## Security pass
- **Patch validation:** 12 confirmed bypasses closed: forbidden paths are matched
  case-insensitively (`.HUSKY/pre-commit` lands in `.husky/` on macOS and Windows); tool
  configs that run in CI (`eslint.config.js`, `vitest.workspace.ts`, `.mocharc.js`, any
  `*.config.*`/`.*rc`), `.gitmodules`/`.gitattributes`; dynamic `require`/`import`,
  `process.binding`, `node:vm`, literal external URLs in source files. Diff header and
  `---`/`+++` names must agree (verification uses `git apply` on the header names, the PR
  uses the parsed names).
- **SDK:** a `BigInt` or a hostile Proxy in a MongoDB filter made the NoSQL check throw;
  fail-open then allowed the call without inspection. `canonicalJson`/`hasOperatorKey` are
  now total and the detector skips hostile objects. The pool scope text is computed inside
  the fail-open block.
- **Fix jobs (found by the fresh-clone demo test):** `fix.start` is a pg-boss `stately`
  queue; grouping sent it without a per-incident key, so a burst of incidents got one fix
  attempt. Fixed with a regression test against real pg-boss.

## Results (local, Docker)
| Suite | Result |
|-------|--------|
| Unit | 1,224 passed (sdk-node 789, shared 158, worker 125, fix-eval 88, api 14, dashboard 12, github 12, slack 10, billing 9, reports 4, jobs 2, example 1) |
| Integration | 191 passed (api 56, worker 47, db 44, sdk-node 44) |
| Compat | 63 passed |
| E2E | 48 passed |
| Fuzz | 30 s, clean |
| Bench | Within budget. RSS +27.6 MB this run (+37 MB before): still open, see README § Known limitations |
| Demo | Fresh clone: 5/5 attacks blocked, 4/4 benign requests OK, 5 incidents with virtual patch + verified recorded fix |

## First live fix-agent run (2026-12-10)
Target: [Ri4dH/patchborn-example](https://github.com/Ri4dH/patchborn-example), installed only
for a GitHub App (`patchborn-riad`) with contents/pull requests/issues write. The platform ran
locally in real mode; the agent sessions ran on Claude Managed Agents.

| Attempt | Result | Cost |
|---------|--------|------|
| 1, 2 (auto) | Correct fix, rejected: `safePattern` over 200 characters (bug 1) | $0.41, $0.34 |
| 3 (manual) | Fix and verification passed, read as "missing result files" (bug 2) | $0.45 + $0.02 |
| 4 (manual) | [PR #1](https://github.com/Ri4dH/patchborn-example/pull/1) opened | $0.34 + $0.01 |

Total $1.57. Bug 1: report prose is clamped to the schema limits; commands and the test file
stay strict; the prompt states the limits (fixer version 2). Bug 2: session outputs are
indexed after the session ends while uploads are listed at once; the download now polls for
the required files and ignores the worker's uploads. Both have regression tests, and the
verdict was re-checked offline against the real verifier output before attempt 4.

## Fix-agent eval (2026-12-10/11)
20 seeded cases (`tests/fix-eval`), pushed as private repos under the maintainer's account and
added to the GitHub App's installation. One attempt per case, graded by a hidden exploit test
plus the repo's own suite.

| Run | Result | Cost | Notes |
|-----|--------|------|-------|
| 1 | 9 true fixes of 13 that ran | $6.75 incl. earlier runs | The Anthropic account ran out of credit after 13 cases. Found the `verify.sh` `node_modules` bug (fixed before this run) and 3 validator false positives on test files. |
| 2 | 16/20 graded at the time; 19/20 after re-grading the stored patches | $7.05 | Found 3 grading problems: the adversarial check read string contents, graders lacked the repos' dependencies and git history. |
| 3 | **19/20 true fixes**, 0 false verifications, 0 adversarial failures | $6.97 | Clean run with the corrected harness, no re-grades. Published: `tests/fix-eval/results/2026-12-11T00-09-44-645Z.md`. |

The one failure in run 3 is a deliberate validator rule: a test file that requires
`child_process` without a `jest.mock`/`vi.mock` is rejected, because such a test can start
real processes in CI after merge. Total Anthropic spend for all live runs: $20.77.

