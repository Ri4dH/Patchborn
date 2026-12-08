# ADR-0012: Auth topology and dashboard API protection

- Status: accepted
- Date: 2026-12-08

## Context
docs/03 says the dashboard talks to the API only, with Better Auth (GitHub OAuth) and
session cookies (`HttpOnly`, `Secure`, `SameSite=Lax`) plus CSRF protection on mutations
(docs/09). The dashboard and API are separate deploys.

## Decision
- **The dashboard proxies `/api/*` to the API** (Next.js rewrites). The browser only ever
  talks to the dashboard origin, so Better Auth's session cookie is first-party,
  `SameSite=Lax` and `Secure` in production; no cross-site cookies or CORS are needed.
  Better Auth runs inside the API at `/api/auth/*` with `baseURL = DASHBOARD_ORIGIN`.
- **CSRF**: every non-GET dashboard request must carry `Origin: DASHBOARD_ORIGIN`
  (Better Auth applies its own trusted-origin check to `/api/auth/*`).
- **Org selection**: `x-org-id` header or the user's first membership; the membership is
  checked on every request, then all queries run under RLS for that org. Owners/admins may
  change settings, tokens and virtual patches; members can view, ignore and request fixes.
- A **personal org** is created when a user signs up (Better Auth `databaseHooks`), so the
  first screen is "create your app" (docs/02 F1).
- Email + password sign-in exists only for tests and local development
  (`AUTH_ALLOW_PASSWORD=true`); the API refuses to start with it in production. Production
  sign-in is GitHub only.
- Session resolution sits behind a `SessionResolver` interface so services are unit
  tested with a fake.

## Consequences
- Sign-up → app → token → first heartbeat is a few API calls (integration test measures
  it); the < 2 min target is a UX matter of the dashboard flow.
- Deploys need `DASHBOARD_ORIGIN`, `BETTER_AUTH_SECRET` and a GitHub OAuth app whose
  callback is `<DASHBOARD_ORIGIN>/api/auth/callback/github`.
