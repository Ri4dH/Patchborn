# ADR-0015: GitHub App integration

- Status: accepted
- Date: 2026-12-08

## Context
docs/06/07 call for a GitHub App (Octokit) for repo linking, webhooks, read-only tokens for
the fix agent and write access for PRs, with signature verification and idempotency.

## Decision
- `packages/github` exposes a narrow `GitHubApp` interface (install repos, user access check,
  scoped token minting, branch head, file read, compare, branch commit, open PR) with an
  Octokit implementation and an in-memory fake. **It has no merge operation at all**, and a
  test asserts that (CLAUDE.md invariant 5). PRs are opened non-draft with labels; auto-merge
  is never requested.
- **Install flow**: the API issues `https://github.com/apps/<slug>/installations/new?state=…`
  with an HMAC-signed, 30-minute state bound to org, user and app. On return, the
  `installation_id` is treated as attacker-controlled: the user's own GitHub OAuth token
  (from Better Auth) must list that installation, and a chosen repository must be part of it.
- **Webhooks** (`/webhooks/github`): raw-body HMAC-SHA256 check, delivery id claimed once in
  `webhook_deliveries`, Zod payloads. `pull_request` closed on a `patchborn/` branch →
  `PullRequestMerged` / `PullRequestClosed` (only from `fix_proposed`); `installation`
  deleted/suspended and `installation_repositories` removed → repository unlinked. Deploy
  detection uses heartbeat SHAs + the compare API, not `push` events.
- Installation tokens are minted per use and never stored; the fix agent's token is
  `contents: read` for one repository (docs/07 step 4).

## Consequences
- The maintainer creates one GitHub App per environment (docs/self-hosting.md), with the webhook
  URL and setup URL listed in `.env.example`.
