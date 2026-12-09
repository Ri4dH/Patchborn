# ADR-0023: Docs site inside the dashboard app

- Status: accepted
- Date: 2026-12-08

## Context
M5.4 asks for a docs site (quickstart, how detection works, privacy commitments, FAQ),
reviewed against docs/09. The architecture has no docs app, and adding a docs framework
would need an ADR anyway.

## Decision
- The docs are public, statically generated pages under `/docs` in `apps/dashboard`. They
  are already deployed, already on the stack, and need no sign-in.
- The content is typed data (`apps/dashboard/lib/docs/content.ts`), not Markdown, so it
  needs no Markdown dependency and can quote the real constants: brand values, env var
  names, the snippet limit, plan retention, and `RETENTION` (moved to `packages/shared`,
  also used by the retention code).
- **Review against docs/09 is a test.** It parses docs/09's customer-facing commitments and
  subprocessor list and fails if the privacy page is missing any of them. Adding a
  commitment to docs/09 therefore fails the test until the page says it too.
- The FAQ says Fastify and Next.js adapters are "on the roadmap" until M6 ships them.

## Consequences
- Editing the docs needs a deploy of the dashboard. If marketing wants a CMS later, this
  ADR is revisited.
