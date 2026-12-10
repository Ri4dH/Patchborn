# Security checklist (docs/09), M5.6 hardening pass

Status as of 2026-12-08. **Done** = implemented and covered by a test. **Ops** = needs real
accounts or infrastructure; it is listed in the self-hosting guide (docs/self-hosting.md) and was not done while
building.

## Threat model

| # | Mitigation | Status | Evidence |
|---|-----------|--------|----------|
| T1 | Minimal SDK deps (2) | Done | `scripts/verify-sdk-pack.mjs`, ADR-0010 |
| T1 | Trusted publishing with provenance, manual approval | Ops | `.github/workflows/release-sdk.yml` (environment approval); npm 2FA + trusted publisher setup |
| T1 | Actions pinned by SHA, lockfile-pinned build | Done | `ci.yml`, `codeql.yml`, `release-sdk.yml`; `pnpm install --frozen-lockfile` |
| T1 | Reproducible build check | **Open** | `verify-sdk-pack.mjs` checks the tarball's contents and runs it from a clean install; a byte-for-byte rebuild comparison is not built yet (add to the release workflow before 1.0) |
| T1 | Base image pinned by digest | Ops | `Dockerfile` comment: pin at release time |
| T2 | Declarative config, Ed25519-signed, last good config kept | Done | SDK `config/verify.ts` tests, e2e kill switch / settings ≤ 60 s |
| T2 | Signing key in KMS / sealed secret | Ops | Fly secret `CONFIG_SIGNING_KEY` |
| T3 | Write-only, per-environment, revocable, hashed tokens | Done | `sdk-token.ts`, db + api tests |
| T3 | Rate limits | Done | `rate-limit.ts`, api 429 tests |
| T3 | Anomaly alert on event spikes | Ops | 429s are logged; alert rule in Sentry/Fly metrics at launch |
| T4 | Snippet ≤ 256, redacted in SDK and again on the server; no bodies/headers/cookies | Done | `redact.ts` tests, api re-redaction test, e2e local-only output checks |
| T4 | IPs hashed by default | Done | salted hash in ingest; `showRawIps` setting |
| T5 | Payload delimited + labeled untrusted, no write credentials, deterministic validation, verification, human review | Done | bundle tests, ADR-0016/0017/0018, eval adversarial cases |
| T6 | `networking: limited`, web tools off, read-only token | Done | `agents/` config tests, runner tests |
| T7 | `org_id` + RLS on every tenant table | Done | db catalog test: every `org_id` table has RLS + a policy; cross-tenant tests |
| T7 | No raw SQL outside `packages/db` | Done | queries only in `packages/db` (tests use raw SQL for fixtures only) |
| T8 | Installation tokens per job, minimal permissions and repos | Done | `mintToken` (contents: read, one repo); pipeline test |
| T8 | Audit log of every token mint | Done (M5.6) | `OctokitGitHubApp` `onTokenMint` → `admin_audit_log` (`github.token_minted`); github + worker tests |
| T8 | Key rotation runbook | Done (M5.6) | `docs/runbooks/deploy.md` §Rotating secrets |
| T9 | Linear-time lexers, caps, time budget | Done | lexer property tests, bench |
| T10 | Self-attack ownership handshake | Ops/M6 | docs/08 (M6) |
| T11 | Webhook signature, idempotency, replay window | Done | GitHub + Stripe webhook tests (5-minute window on Stripe) |

## Data inventory

| Data | Retention | Status |
|------|-----------|--------|
| Detections | 7/30/90 days by plan | Done: retention job, capped by plan |
| Incidents, events | Life of account + 30 days | **Open**: account deletion is not built yet (no delete-org flow). Planned with M7 account settings |
| Instance metadata | 30 days after last heartbeat | Done (M5.6): `deleteStaleInstances` in retention |
| Routes | Life of app | Done (templates and param names only) |
| Repo code (agent sessions) | ≤ 7 days | Done: retention deletes sessions |
| Fix outputs | 30 days | Done: `fix_outputs` (ADR-0019); logs are not stored |
| User accounts | Life of account | Done |

## Application security baseline

| Item | Status | Evidence |
|------|--------|----------|
| Own API runs the SDK in block mode | Done (M5.6) | Dockerfile CMD + `PATCHBORN_MODE=block` in `deploy/fly/api.toml`; `/healthz` reports `selfProtected`; e2e: the real API process ingests every exploit's payload with no self-detections |
| Weekly dependency updates | Done (config) | `.github/renovate.json`; active once the repo is on GitHub |
| `npm audit` in CI | Done | `pnpm audit --prod --audit-level high` in `ci.yml`. Today: 1 moderate (esbuild dev server via drizzle-kit, build-time only, not reachable) |
| Secret scanning | Ops | Enable GitHub secret scanning + push protection on the repo |
| CodeQL | Done (config) | `.github/workflows/codeql.yml` (security-extended) |
| CSP, HSTS, frame-ancestors none | Done (M5.6) | Nonce-based CSP via `proxy.ts`, no `'unsafe-inline'` scripts; e2e checks that every script carries the nonce and that nonces change per request; `/api/*` gets `default-src 'none'` |
| Cookies HttpOnly, Secure, SameSite=Lax | Done | e2e checks HttpOnly + SameSite=Lax; Secure when the base URL is https (`useSecureCookies`) |
| CSRF on mutations | Done | Origin check on every dashboard mutation (ADR-0012), api tests |
| Admin endpoints: owner + re-auth, audited | Done | admin tests (fresh session ≤ 10 min, audit log) |
| Responsible disclosure | Done (M5.6) | `/.well-known/security.txt`; security@ mailbox is Ops |

## Customer-facing commitments
Kept in sync with the public privacy page by `apps/dashboard/test/docs.test.ts` (M5.4).
