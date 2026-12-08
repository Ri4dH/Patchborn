# Runbook: deploy staging and production (M3.8)

Nothing in this repo creates cloud resources by itself. These are the commands to run once
the accounts exist (see the go-live checklist in the final report).

## One-time setup per environment (`staging`, then `production`)
1. **Neon**: create a project per environment (or a `staging` branch of production) and a
   database `patchborn`. Copy the pooled connection string → `DATABASE_URL`.
2. **Keys**:
   - `node scripts/gen-config-key.mjs` → `CONFIG_SIGNING_KEY` (store as a Fly secret; move to a
     KMS-backed signer before GA, docs/09) and the public key for `CONFIG_PUBLIC_KEYS` in the
     SDK release build.
   - `openssl rand -hex 32` → `IP_SALT_SECRET`, another → `BETTER_AUTH_SECRET`.
3. **GitHub OAuth app** (one per environment): callback
   `https://<dashboard-host>/api/auth/callback/github` → `GITHUB_CLIENT_ID/SECRET`.
4. **Fly apps** (region `fra`, adjust as needed):
   ```bash
   fly apps create patchborn-api-staging
   fly apps create patchborn-worker-staging
   fly apps create patchborn-dashboard-staging
   fly secrets set -a patchborn-api-staging DATABASE_URL=… CONFIG_SIGNING_KEY=… IP_SALT_SECRET=… \
     BETTER_AUTH_SECRET=… GITHUB_CLIENT_ID=… GITHUB_CLIENT_SECRET=… DASHBOARD_ORIGIN=https://… \
     PLATFORM_ADMIN_USER_IDS=usr_… SENTRY_DSN=…
   fly secrets set -a patchborn-worker-staging DATABASE_URL=… RESEND_API_KEY=… EMAIL_FROM=… \
     DASHBOARD_ORIGIN=https://… SENTRY_DSN=…
   fly secrets set -a patchborn-dashboard-staging API_URL=http://patchborn-api-staging.internal:4000
   ```
5. **Sentry**: one project per service; DSNs as above. Request data is never sent (see
   `apps/*/src/sentry.ts`).

## Deploy
```bash
pnpm ci:local                                   # everything green locally first
fly deploy -c deploy/fly/api.toml -a patchborn-api-staging          # runs migrations first
fly deploy -c deploy/fly/worker.toml -a patchborn-worker-staging
fly deploy -c deploy/fly/dashboard.toml -a patchborn-dashboard-staging
```
Smoke test: sign in, create an app, run the example app against staging with the token
(`PATCHBORN_ENDPOINT=https://<api-host>`), run `node tests/e2e/exploits/run.ts`, see the
incident and the email. Then repeat for production.

## Global kill switch (SDK misbehaving in the wild)
1. Sign in to the dashboard as a platform admin (fresh session, < 15 min old).
2. `POST /api/admin/kill-switch {"enabled": true, "reason": "…"}` (from the dashboard origin):
   ```bash
   curl -X POST https://<dashboard-host>/api/admin/kill-switch \
     -H "origin: https://<dashboard-host>" -H "content-type: application/json" \
     -b "<session cookie>" -d '{"enabled":true,"reason":"SDK x.y.z crash loop"}'
   ```
3. Every SDK applies it on its next heartbeat (≤ 60 s): all detectors `off`, no virtual
   patches. The action is in `admin_audit_log`.
4. Ship a fixed SDK, then switch it off again with a reason.

Customers can also disable the SDK themselves with `PATCHBORN_DISABLE=true`.
