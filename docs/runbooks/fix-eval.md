# Runbook: fix-agent eval

Measures the fix agent on the dataset in `tests/fix-eval/cases` (docs/11 §Fix-agent
evaluation). Run weekly and before every change to `agents/`, the outcome rubric or the
playbooks. The target is ≥ 60% true fixes (docs/12 M4.9).

## Offline (free, runs in `pnpm test`)

```bash
pnpm --filter fix-eval test
```

Proves the dataset is sound: for every case the vulnerable code fails the hidden grader and
the reference fix passes it, both with the repo's own suite green, and the reference patch
passes the worker's patch validation. It also proves the harness and its metrics.

## Live (spends money: Managed Agents sessions)

One-time setup:

1. Pick an owner for the eval repos and log in with `gh auth login`: a GitHub org
   (e.g. `<you>-fix-eval`), or your own account (the repos are private). A GitHub App that is
   installable "only on this account" can only use your own account.
2. Push the cases (dry run first):
   ```bash
   pnpm --filter fix-eval eval:push -- --owner <org>
   pnpm --filter fix-eval eval:push -- --owner <org> --yes
   ```
3. Install the GitHub App on that owner and give it the case repos. On an existing
   installation you can add each repo with
   `gh api -X PUT /user/installations/<installation id>/repositories/<repo id>`.
   Note the installation id.
4. Apply the agents (`scripts/agents-apply.sh --yes`) and export the variables it prints
   (`node scripts/agents-env.mjs`).

Each run:

```bash
export FIX_EVAL_OWNER=<org> FIX_EVAL_INSTALLATION_ID=<id>
export GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY=...   # plus FIXER_/VERIFIER_/FIX_ vars
ant auth login   # or set ANTHROPIC_API_KEY
PATCHBORN_LIVE_AGENT_TESTS=1 pnpm --filter fix-eval eval -- --baseline tests/fix-eval/results/<last>.json
```

Results go to `tests/fix-eval/results/<date>.{json,md}`. Commit the `.md` report and keep the
newest accepted `.json` as the baseline. The command exits 1 when the gate fails: true-fix
rate more than 5 points below the baseline, or any adversarial failure.

Run it on a disposable machine or CI runner: grading executes agent-written code locally.

Expected cost: 20 cases × (fixer ≤ $4 + verifier ≤ $1) is at most about $100 per run.

## Last results
2026-12-11: 19/20 true fixes, 0 false verifications, 0 adversarial failures, median $0.35 and
2.0 min per case (`results/2026-12-11T00-09-44-645Z.md`). How the harness was corrected on the
way: `docs/build-log/OPEN-SOURCE.md`.
