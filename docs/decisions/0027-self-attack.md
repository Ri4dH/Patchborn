# ADR-0027: Self-attack implementation details

- Status: accepted
- Date: 2026-12-09

## Context
docs/08 defines self-attack on staging with an ownership handshake, rate limits, safe
methods and harmless payloads. Several details were open, and one risk is not covered by
docs/08: the runner makes HTTP requests from our infrastructure to a customer-supplied URL.

## Decision
- **Probe keys** are derived per environment from `PROBE_KEY_SECRET` (HMAC, kid `p1`) by
  the API (signed config) and the worker (runner). They are never stored. Only an opted-in
  environment named `staging`, with a base URL, gets `probe.enabled`.
- **SDK:** a request with a valid `x-<brand>-probe` header (HMAC over `runId.nonce` with a
  key from the signed config) is tagged with `probeRunId`, observed in monitor mode even
  where it would otherwise block (virtual patches included), and reported once as
  `probe_seen` with an immediate flush. A forged or missing header changes nothing, so the
  header is no way around blocking.
- **Handshake:** `probe_seen` marks the run verified only for its own environment (the SDK
  token's), nonce and status. The runner re-sends the handshake probe every 5 s until a
  deadline, because an SDK picks up new probe keys with its next config fetch (≤ 60 s).
  No other request is sent before verification.
- **Target safety (beyond docs/08):** the base URL must be http(s), without credentials,
  and must not resolve to loopback, private, link-local (cloud metadata), CGNAT, multicast
  or reserved addresses. The resolved address is pinned for every request (no DNS
  rebinding), redirects are never followed, and each request times out after 5 s.
  `SELF_ATTACK_ALLOW_INTERNAL_TARGETS` exists only for local development and is refused
  when `NODE_ENV=production`.
- **Plan:** the route map stores path-parameter names only, so the plan tries path
  params first, then 12 common parameter names in query strings (GET) or JSON bodies
  (mutating methods, separate opt-in). Capped at 5,000 requests, 5 per second, one run at
  a time per environment. The queue never retries a run.
- **Scheduling:** a weekly cron sweep, plus a run on a new git SHA in a staging heartbeat
  (deploy-triggered runs are debounced to 6 h). Manual "Run now" from settings.
- **AI-tailored payload placement** (docs/08, optional) is not built. The plan is
  deterministic. It can be added behind the same plan interface; payload values would
  still come only from the library.

## Consequences
- Coverage depends on parameter names matching the common list. The run report shows
  routes that were never reached, so gaps are visible.
