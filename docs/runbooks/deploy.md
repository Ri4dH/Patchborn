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

## Rotating secrets (docs/09 T2, T8)

- **Config-signing key (Ed25519).** SDKs trust only the public keys embedded at build time
  (several are allowed, matched by `kid`). Rotation takes two releases:
  1. `node scripts/gen-config-key.mjs` for a new key `k2`. Build and publish an SDK whose
     `CONFIG_PUBLIC_KEYS` contains **both** `k1` and `k2`.
  2. Wait until heartbeats show most instances on that SDK version. Then set
     `CONFIG_SIGNING_KEY` / `CONFIG_SIGNING_KID=k2` on the API and deploy.
  3. A later SDK release drops `k1`. SDKs that see a signature they cannot verify keep their
     last good config, so they keep protecting during the switch.
  If the private key leaks: set the global kill switch only if a malicious config is
  actually being served, then do steps 1–3 urgently.
- **GitHub App private key.** In the App settings, generate a second key, set
  `GITHUB_APP_PRIVATE_KEY` on API and worker, deploy, then delete the old key in GitHub.
  Token mints are in `admin_audit_log` (`github.token_minted`) to check for misuse.
- **GitHub webhook secret / Stripe webhook secret.** Change it in GitHub (App settings) or
  Stripe (endpoint → roll secret), set `GITHUB_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET`,
  deploy. Deliveries signed with the old secret fail with 403 and are retried by the sender.
- **`BETTER_AUTH_SECRET`.** Rotating signs everyone out. **`IP_SALT_SECRET`.** Rotating
  breaks continuity of hashed IPs in new detections; old rows keep their old hashes.
- **SDK tokens** are rotated by customers on the setup page (create new, deploy, revoke old).
