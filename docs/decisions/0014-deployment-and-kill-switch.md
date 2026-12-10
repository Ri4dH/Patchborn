# ADR-0014: Deployment, observability and the global kill switch

- Status: accepted
- Date: 2026-12-08

## Context
M3.8 asks for staging + production on Fly.io and Neon, Sentry, and a global kill switch
that turns SDKs off within 60 s. The maintainer's rule is that no cloud resources are created
by the build; docs/09 requires admin actions to need owner role + re-auth and to be audited.

## Decision
- **Images**: one multi-target `Dockerfile` (`api`, `worker`, `dashboard`), built with the
  frozen lockfile, `pnpm deploy --prod` runtime folders, non-root user. Pin the base image
  by digest at release time.
- **Fly**: `deploy/fly/{api,worker,dashboard}.toml`; the API's `release_command` runs the
  Drizzle migrations once per release. Staging and production are separate Fly apps and
  separate Neon projects/branches. `docs/runbooks/deploy.md` lists the commands.
- **Sentry**: API and worker only, errors only (no tracing), and `dataCollection` turned
  off for user info, cookies, headers, bodies, query strings, SQL and stack locals; the
  request URL is cut before `?`. The dashboard has no Sentry SDK yet (its server only
  proxies and renders).
- **Global kill switch**: `POST /api/admin/kill-switch` for user ids in
  `PLATFORM_ADMIN_USER_IDS`, requiring a session younger than 15 minutes (re-auth), the
  dashboard origin and a reason. It sets `platform_settings.global_kill_switch`, bumps every
  environment's config version and writes `admin_audit_log`. Platform actions are not
  tenant state, so they are audited in that table rather than in the per-org
  `domain_events` streams.
- SDK heartbeats are 54–60 s and the API caches the flag ≤ 1 s, so every SDK applies the
  switch within 60 s (e2e test).

## Consequences
- Going live is a sequence of `fly`/Neon/GitHub/Resend/Sentry steps for the maintainer (final
  report checklist); the repo needs no changes for it.
