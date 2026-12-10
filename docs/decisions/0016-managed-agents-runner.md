# ADR-0016: Managed Agents runner behavior

- Status: accepted
- Date: 2026-12-08

## Context
docs/07 specifies the fix pipeline on Anthropic Managed Agents behind a `FixRunner`
interface. Implementing it (M4.3, with the `claude-api` skill and the installed
`@anthropic-ai/sdk` 1.18.0 types) required a few decisions the docs leave open.

## Decision
- **Control plane vs data plane**: agents and the environment exist only as files in
  `agents/`, synced with `ant apply`; application code never calls `agents.create()` or
  `environments.create()`. Sessions pin `{type: "agent", id, version}` from env vars
  (`FIXER_AGENT_VERSION`, …), so prompt changes roll out only when a version is bumped.
- **Sessions**: one fixer session per attempt, kicked off with a single
  `user.define_outcome` (description + rubric, `max_iterations: 3`) in `initial_events`;
  a hard session `budget` (`max_list_cost` in cents) per attempt; the repo is mounted as a
  `github_repository` resource checked out at the target commit with a read-only
  installation token, which stays in Anthropic's git proxy. Bundle files mount under
  `/mnt/session/uploads/`. The verifier session gets the patch and `verify.sh` and a
  one-line `user.message`.
- **Unattended approvals**: any tool call paused for approval (`evaluated_permission: ask`)
  is answered `deny`; the run never auto-allows.
- **Draining**: stream + event-list backlog on every (re)connect, deduplicated by event id,
  up to 5 reconnects; terminal on `session.status_idle` with any stop reason except
  `requires_action`, or `session.status_terminated`. Mapping: `end_turn` → completed,
  `budget_reached` → budget_exceeded (the budget is never raised), `refusal` → refused,
  `retries_exhausted` / terminated → error. Abort sends `user.interrupt`.
- **Outputs**: listed with `scope_id` (+ `managed-agents-2026-04-01` beta) and downloaded,
  retrying the indexing lag. Cost comes from the session's `usage.list_cost`.
- **Retention**: `deleteSession` deletes the session's files and the session. This is the
  product's documented data commitment (docs/09: code processed only for the incident and
  deleted within 7 days), so the retention job calls it; nothing else deletes or archives
  Managed Agents resources, and agents/environments are never archived.

## Consequences
- The live run against a real repository (M4.3 AC) needs an Anthropic workspace, applied
  agents and a GitHub App installation; it is gated behind `PATCHBORN_LIVE_AGENT_TESTS=1`
  and listed in the self-hosting guide (docs/self-hosting.md).
