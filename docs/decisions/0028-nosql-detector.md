# ADR-0028: MongoDB NoSQL-injection detector

- Status: accepted
- Date: 2026-12-09

## Context
M6.3, docs/05 design note: user-input objects with `$` keys reaching MongoDB filters.
Unlike the other detectors, the dangerous input is an *object*, not text inside an
operation string. Adding a detector also changes shared contracts (detector ids, modes,
reasons) and every per-detector table.

## Decision
- **Inputs:** per request, the SDK collects request values that are objects with a
  `$`-prefixed key (query including qs-style `a[$ne]=`, body, params, cookies, and JSON
  text that contains `$`), bounded (depth 10, 500 nodes, 50 results, 4 KB canonical
  JSON).
- **Match:** a filter/update/`$match` object is flagged when it is the same object as a
  request operator object, or equal by canonical JSON. Express 5 re-parses `req.query` on
  each access and apps rename fields, so identity alone misses real attacks. A structural
  match under a different field name is reported with `confidence: medium`. The rare
  collision (a request carrying a stray `{"$ne": null}` while the app's own filter has the
  same object) is accepted: legitimate clients do not send operator objects. Request text
  inside `$where`/`$function`/`$accumulator` (≥ 3 chars) is `NOSQL_WHERE`.
- **Sink:** `mongodb` driver `Collection.prototype` methods, which also covers Mongoose.
  `find`/`aggregate` return cursors synchronously, so blocks throw; the rest reject.
- **Contracts:** `nosql_injection` in `DETECTOR_IDS`, reasons `NOSQL_OPERATOR` and
  `NOSQL_WHERE`. Mode records default a missing detector to `monitor` (stored settings,
  older SDK heartbeats, older cloud configs) and still reject unknown detectors and bad
  values. The SDK verifies config signatures over the config exactly as sent, before
  filling defaults.
- Playbook, copy (dashboard, email, PR, report, docs) updated.

## Consequences
- A detector that is not in the fix-eval dataset yet. Add MongoDB cases before relying on
  its fix rate.
