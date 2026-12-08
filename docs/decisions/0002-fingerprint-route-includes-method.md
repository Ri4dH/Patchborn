# ADR-0002: The fingerprint's route part includes the HTTP method

- Status: accepted
- Date: 2026-12-08

## Context
`computeFingerprint` (docs/04, docs/10) hashes a `routeTemplate`, but the docs don't say
whether it includes the HTTP method. `DetectionEvent.route` has `method` and `template` as
separate fields, while incidents, notifications and `incident.json` show routes as
`GET /api/users` (docs/02, docs/07). The SDK and the cloud must compute the fingerprint the
same way.

## Decision
The route part is `"<METHOD> <template>"` with the method upper-cased, built by
`routeKey(method, template)` in `packages/shared/src/fingerprint.ts`. When the template is
unknown (e.g. plain `node:http` with no router), it is `null` and hashed as `-`. The raw
path is never used because it has unbounded cardinality.

## Consequences
- `GET /users` and `POST /users` reaching the same sink from the same function are separate
  incidents. They are usually separate handlers anyway, and a virtual patch on one must not
  block the other.
- docs/10 §Fingerprint documents this. Golden test vectors in
  `packages/shared/test/fingerprint.test.ts` pin the exact output.
