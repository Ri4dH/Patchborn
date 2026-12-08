# ADR-0005: Pool-level SQL wrappers and stable sink names

- Status: accepted
- Date: 2026-12-08

## Context
docs/04 wraps `pg` `Client.prototype.query` "(covers Pool)" and mysql2 `Connection`
methods. Both drivers' pools queue a call when every connection is busy and run it later
from the callback of whichever query released a connection. AsyncLocalStorage then
carries the *releasing* request's context, so under load a client-level check would use
the wrong request's inputs (missed attacks, misattributed detections).

## Decision
- Also wrap the pool entry points: `pg-pool` `Pool.prototype.query`, mysql2 `Pool`
  `query`/`execute`. They inspect in the caller's context.
- A pool wrapper runs the original inside a small "sink scope" (`AsyncLocalStorage` with
  `{family, text}`); the nested client call for the *same SQL text* skips inspection. Any
  other client call (including a user's callback issuing a new query) is inspected.
- Sink names are stable per driver regardless of call path: `pg.Client.query`,
  `mysql2.Connection.query`, `mysql2.Connection.execute`. Fingerprints therefore do not
  change when an app switches between pool and client usage.
- mysql2's promise API wraps the callback API and is covered without its own wrapper.

## Consequences
- Correct context under pool saturation; no double events.
- One extra AsyncLocalStorage `run` per pool call inside a request (sub-microsecond).
