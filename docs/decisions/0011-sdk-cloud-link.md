# ADR-0011: SDK cloud link (reporter, poller, keys, shutdown)

- Status: accepted
- Date: 2026-12-08

## Context
M3.3 connects the SDK to the cloud (docs/04 §Reporter, §Config poller). A few points the
docs leave open had to be decided.

## Decision
1. **Config-signing public keys** are embedded at SDK build time
   (`CONFIG_PUBLIC_KEYS='[{"kid":"k1","key":"<base64>"}]'`, two keys for rotation). For a
   **non-default endpoint** (self-hosted, staging, tests) one extra key may come from
   `PATCHBORN_CONFIG_PUBLIC_KEY=kid:base64`. It is ignored for the default production
   endpoint, so production configs are only trusted with embedded keys. Whoever can set the
   app's environment can already replace the SDK, so this adds no new trust.
2. A config is applied only if its Ed25519 signature verifies for a known `kid`, its shape
   validates (hand-written checks; no Zod in the SDK) and it has not expired. Otherwise the
   last good config stays and `configSignatureErrors` is incremented. The last good signed
   config is cached in `os.tmpdir()` per token hash and re-verified on load.
3. `PATCHBORN_MODE=off` beats everything, including virtual patches; otherwise virtual
   patches force `block`, then the env mode override, then cloud modes.
4. **No SIGTERM handler.** Adding one changes the app's signal semantics (the process no
   longer exits by default). The SDK flushes on `beforeExit` and on `patchborn.shutdown()`
   (documented for graceful shutdown and serverless), each bounded to 2 s.
5. Reporter: ring buffer of 1,000 (oldest dropped and counted), flush every 10 s, at 100
   events, at once for the first blocked event of a fingerprint, and again after an
   in-flight request if events piled up; one request in flight; exponential backoff with
   jitter capped at 5 min; `Retry-After` honored; a 401 stops reporting (protection
   continues); other 4xx batches are dropped and counted.
6. Heartbeats run every 54–60 s (jitter below the 60 s interval rather than ±10%) so a config
   change such as the global kill switch reaches every SDK within 60 s (M3.8 AC). The API
   caches the kill-switch flag for at most 1 s.
7. Route discovery (heartbeat route map) records `method + template + param names` on
   response `finish`, only when a token is configured.

## Consequences
- With the cloud down the app is unaffected (e2e): requests are served normally and
  blocking still works from the local/last-good config.
- Release builds must set `CONFIG_PUBLIC_KEYS`; the self-hosting guide (docs/self-hosting.md) covers key creation.
