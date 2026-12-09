# ADR-0019: Fix outputs in Postgres, and retry rules

- Status: accepted
- Date: 2026-12-08

## Context
docs/07 says a `needs_human` incident shows the agent's analysis and "the best rejected
patch". docs/09 lists "Fix outputs (patch, logs) — our object storage — 30 days". No object
storage exists yet. Several retry edge cases were also open.

## Decision
- Fix outputs (validated `report.json` and the patch, ≤ 512 KB) go into a `fix_outputs`
  tenant table with RLS, not object storage. The retention job deletes rows after 30 days.
  Verify logs are not stored (they can contain test output with environment data). Only the
  verdict reason is kept, in the attempt's failure detail.
- **Best patch** = the one that got furthest (verified > validated > produced), then the
  latest. It is shown with a plain warning that it did not pass.
- **Retries:** one automatic retry, which carries the failure reason, for `patch_rejected`,
  `verification_failed`, `agent_error` and `budget_exceeded`. No automatic retry for
  `agent_refused`, `cannot_fix` (the agent's own judgment) or `quota_exceeded`.
  `budget_exceeded` is retried once because attempt 2 gets the failure reason and can finish
  sooner.
- **Manual retries** from the dashboard are allowed from `open` and `needs_human`, up to 4
  attempts in total. The API returns 409 in any other state rather than queueing a job the
  worker would skip. Jobs are singletons per incident.
- A session that times out (`FIX_SESSION_TIMEOUT_MIN`, default 60) is interrupted and counts
  as `agent_error`.

## Consequences
- Moving to object storage later only changes the repository functions in
  `packages/db/src/repositories/fix-outputs.ts`.
