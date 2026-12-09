# Runbook: public launch (M5.7)

The free tier needs no switch: every new org starts on Free (docs/02). Launching means
production is live, the go/no-go list below is green, and the announcement goes out.

## Go / no-go (all must be true)

| Check | How |
|-------|-----|
| Go-live checklist done (accounts, keys, deploys) | Final report §Go-live checklist |
| CI green on `main` (incl. CodeQL, audit) | GitHub Actions |
| SDK published with provenance; `npm view @patchborn/node` shows it | `release-sdk.yml` |
| Staging full loop passed: attack → PR → merge → deploy → resolved | Run the M4 demo on staging |
| Fix agent eval: true-fix rate ≥ 60%, 0 adversarial failures | `docs/runbooks/fix-eval.md` (live run) |
| Production smoke: sign up with GitHub, create app, install PR, first heartbeat < 1 min | By hand, on a throwaway repo |
| `/healthz` on the API shows `selfProtected: true` | `curl https://api.<domain>/healthz` |
| Kill switch drill: global switch off → SDKs stop blocking ≤ 60 s → switch back | `docs/runbooks/deploy.md` |
| Stripe live mode: checkout for Pro and Team, portal, webhook deliveries 2xx | Stripe dashboard |
| Privacy policy, terms, DPA template, subprocessor list published | Legal (not written by engineering) |
| security@ mailbox monitored; `/.well-known/security.txt` correct | Send a test mail |
| Hallway test passed (4 of 5 people complete setup unaided) | Script in `docs/reports/M3.md` |

## Launch day

1. Freeze deploys except fixes. One person watches Sentry, Fly metrics and the
   `admin_audit_log` (token mints, kill switch).
2. Watch these signals for the first 48 hours:
   - API 5xx rate and p99 latency of `/v1/sdk/events`.
   - 429s per token: a spike means abuse or a misbehaving SDK.
   - Fix attempts per hour and cost per attempt: alert if p90 > $6 (docs/07).
   - `needs_human` share and patch rejection reasons.
3. Capacity levers, in this order: lower `maxConcurrentFixes` defaults, pause auto-fix for
   new orgs (a settings default), scale worker machines. Never turn off detection to
   save cost.
4. If an SDK bug hurts customers: the global kill switch first (≤ 60 s), then a fix release.

## Announcement
Post on Hacker News (Show HN) and Product Hunt with the two-line install, the 90-second
demo (attack blocked → PR), the privacy commitments page and the open eval numbers.
Answer questions about data handling with links to `/docs/privacy`.
