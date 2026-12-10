# ADR-0013: Dashboard implementation choices

- Status: accepted
- Date: 2026-12-08

## Context
docs/03 fixes Next.js App Router + Tailwind + shadcn/ui for the dashboard, talking to the API
only, with security headers (docs/09). M3.6 needed a few concrete choices.

## Decision
- **API proxy as a route handler** (`app/api/[...path]/route.ts`), not `next.config`
  rewrites: rewrites are baked in at build time, so `API_URL` could not change per deploy.
  The handler forwards only `cookie`, `content-type`, `origin`, `x-org-id`, `user-agent`,
  `accept` and passes `Set-Cookie` back. Server components call the API directly with the
  forwarded cookie.
- **shadcn/ui style without the generator**: a handful of components (Card, Badge, Button,
  Code, Empty) in `components/ui` following shadcn conventions, with no extra runtime
  dependencies (no Radix, cva or tailwind-merge needed yet). The CLI can be adopted later.
- **Security headers** on every page: CSP (`frame-ancestors 'none'`, `connect-src 'self'`,
  `form-action 'self' https://github.com`), HSTS, nosniff, referrer and permissions policy.
  `script-src` keeps `'unsafe-inline'` because Next inlines bootstrap scripts; moving to a
  nonce-based CSP is part of the M5.6 hardening pass.
- **Plain-language copy** lives in `lib/copy.ts` (docs/02 §Copy guidelines) and is unit
  tested so every detector and status has text.
- The "5-person hallway test" (M3.6 AC) needs real people; `docs/build-log/M3.md` contains a
  scripted checklist for it, and the e2e test checks the pages render the key facts.

## Consequences
- One more hop for browser API calls (dashboard → API), in exchange for first-party cookies
  and no CORS.
