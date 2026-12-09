# ADR-0025: Security hardening pass (M5.6)

- Status: accepted
- Date: 2026-12-08

## Context
M5.6: complete the docs/09 checklist, and Patchborn protects its own API. The full mapping
is in `docs/security-checklist.md`.

## Decision
- **Nonce-based CSP** replaces ADR-0013's interim `'unsafe-inline'` scripts. A Next 16
  `proxy.ts` sets a fresh 128-bit nonce and `script-src 'self' 'nonce-…' 'strict-dynamic'`
  on every page request, and Next applies the nonce to its own scripts. All pages therefore
  render per request (`connection()` in the root layout), docs included. That is accepted:
  the docs are small and the dashboard is already dynamic. `/api/*` responses get
  `default-src 'none'`.
- **Self-protection.** The API starts with `--import @patchborn/node/register` and
  `PATCHBORN_MODE=block`. `/healthz` reports `selfProtected`. A token for Patchborn's own
  org is optional (without it the SDK protects locally). The e2e runs the real
  `dist/server.js` and feeds it every exploit's payload, which proves our own SDK does not
  flag the ingest path.
- **Token-mint audit** through an `onTokenMint` hook in `OctokitGitHubApp` (explicit mints
  and the client's own), written to `admin_audit_log` in the background. Audit failures never
  fail the GitHub call.
- **Instance retention**: 30 days after the last heartbeat, in the daily retention job.
- **CI**: `pnpm audit --prod --audit-level high`, CodeQL (security-extended, SHA-pinned),
  Renovate weekly with pinned versions and separate review of SDK runtime deps.
- **Disclosure**: `/.well-known/security.txt`.

## Consequences
- Two items stay open and are tracked in the checklist: byte-for-byte reproducible SDK
  builds, and account deletion (the "+30 days" retention of incidents/events). The rest are
  done or need accounts (Ops).
