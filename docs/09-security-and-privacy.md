# 09 — Security and Privacy of Patchborn Itself

Patchborn runs inside customers' production apps and processes their code. We are a
high-value target. Security of the product is a feature.

## Threat model

| # | Threat | Impact | Mitigations |
|---|--------|--------|-------------|
| T1 | Malicious SDK release (compromised npm account/CI) | RCE in every customer app | npm 2FA + trusted publishing with provenance from GitHub Actions only; signed tags; minimal deps (2); lockfile-pinned build; release requires manual approval; reproducible build check |
| T2 | Patchborn cloud compromised → attacker pushes config | Block customer traffic | Config is declarative (cannot execute code); Ed25519-signed with key in KMS (separate from app servers' ability to read it in plaintext); SDK keeps last good config on bad signature; `block` scope limited to matching fingerprints/detectors |
| T3 | SDK token leaked | Fake events, quota abuse | Tokens are write-only (ingest + heartbeat), per environment, revocable, hashed at rest; rate limits; anomaly alert on event spikes |
| T4 | Sensitive data exfiltrated via detections | Privacy breach | SDK sends only matched input snippet (≤ 256 chars, redacted) + operation window; server-side re-redaction; no bodies/headers/cookies; IPs hashed by default |
| T5 | **Prompt injection via attack payload into the fix agent** (attacker crafts a payload that tells the agent to add a backdoor) | Malicious code in a PR | Payload delimited + labeled untrusted; system prompt rule; agent has **no write credentials**; deterministic patch validation (paths, deps, suspicious code); verification; human review required; PR body shows the payload origin |
| T6 | Malicious repo content manipulating the agent | Bad PR / data exfil | Same as T5; `networking: limited` (package registries only); web tools disabled; read-only repo token |
| T7 | Cross-tenant data access (bug in API) | Data breach | `org_id` on all tables + Postgres RLS; integration tests that try cross-tenant reads; no raw SQL outside `packages/db` |
| T8 | GitHub App key compromise | Repo write access across customers | Key in KMS/sealed secret; installation tokens minted per job with minimal permissions and repos; audit log of every token mint; key rotation runbook |
| T9 | SDK used as a DoS vector (expensive input crafted to blow up lexers) | Customer latency | Linear-time lexers, input caps (4 KB/value, 500 leaves), max 5 occurrences checked, tokenization cache, time budget per check (abort → allow + counter) |
| T10 | Self-attack used to attack third parties | Legal/abuse | Ownership handshake, staging-only, rate limits (`docs/08`) |
| T11 | Stripe/GitHub webhook spoofing | State manipulation | Signature verification, idempotency, replay window |

## Data inventory

| Data | Where | Retention | Notes |
|------|-------|-----------|-------|
| Detection snippets (redacted) | `detections` | 7 days by default, up to 90 (per-app setting; plan caps only with billing) | Partitioned; dropped by job |
| Incidents, events | `domain_events`, projections | Life of account + 30 days | Contains redacted evidence only |
| Instance metadata | `instances` | 30 days after last heartbeat | Hostnames hashed |
| Route templates + param names | `routes` | Life of app | Never values |
| Repo code | Managed Agents session (Anthropic) | Deleted ≤ 7 days after session | Only with auto-fix opt-in |
| Fix outputs (patch, logs) | Our object storage | 30 days | Logs scrubbed of env-like secrets |
| User accounts | `users` | Life of account | GitHub id, email, name |

## Redaction rules (SDK and server, same code in `packages/shared/src/redact.ts`)
- Truncate snippets to 256 chars (input) / 160 chars (operation window).
- Mask: emails → `e***@d***.com`; JWTs (`eyJ…\.…\.…`) → `[jwt]`; long hex/base64 (≥ 32
  chars) → `[secret]`; credit-card-like digit runs (Luhn) → `[card]`; `password=`,
  `token=`, `api_key=` values → `[redacted]`.
- Never include header values except the allowlisted ones in `docs/04`, and even those only
  when they are the matched input.

## Secrets management
- Local: `.env` (gitignored), `.env.example` documents all vars.
- Production: Fly secrets for runtime config; Ed25519 config-signing key and GitHub App
  private key in a KMS / sealed secret with access only from the worker/API that needs it.
- Anthropic: API key (or workload identity) only in the worker.
- SDK tokens: format `pb_live_<26 char ulid><32 char random>`; store `prefix` (first 12)
  + sha256 hash. Shown once at creation.

## Application security baseline (we eat our own cooking)
- Patchborn's own API runs the Patchborn SDK in `block` mode.
- Dependency updates weekly (Renovate), `npm audit` in CI, secret scanning, CodeQL.
- Security headers on dashboard (CSP, HSTS, frame-ancestors none).
- Session cookies: `HttpOnly`, `Secure`, `SameSite=Lax`; CSRF protection on mutations.
- Admin endpoints (kill switch, plan overrides) require owner role + re-auth; every use is a
  domain event with actor.

## Third-party services an instance can use
All optional except the database; each is off until configured: subprocessor list
(Anthropic, GitHub, Slack, Stripe, Resend, Sentry).
- Anthropic: the fix agent (only with auto-fix enabled and consent recorded).
- GitHub: repository access you grant through your GitHub App.
- Slack: alerts and buttons. Stripe: the optional billing module. Resend: email. Sentry:
  error reports with request data removed.

## Responsible disclosure
Report vulnerabilities privately through GitHub's private vulnerability reporting
(`SECURITY.md`). `/.well-known/security.txt` points there.

## Customer-facing commitments (docs page)
1. The SDK fails open and has a kill switch (`PATCHBORN_DISABLE=true`).
2. We never receive request bodies, cookies, or full headers.
3. Code is only processed when auto-fix is enabled, only for the incident, and deleted
   within 7 days.
4. We never merge or deploy code.
