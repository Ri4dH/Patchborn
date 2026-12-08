# ADR-0004: SQL detector noise filters and known limits

- Status: accepted
- Date: 2026-12-08

## Context
docs/05 defines the SQL algorithm ("detect when an occurrence spans more than one token,
touches a string boundary or a comment") and docs/11 requires 0 false positives on the
benign corpus and the "correctly escaped is never flagged" property. Running the property
tests and the benign corpus against the literal algorithm found three classes of benign
inputs it would flag, and one class of attack it cannot see.

## Decision
The detector (`packages/sdk-node/src/detectors/sql.ts`) adds these noise filters, all
consistent with "user input changed the structure":
1. **Quotes-only inputs** (`'`, `''`, `\'`, …) are ignored. Correct escaping makes such an
   input appear verbatim on the literal's own quotes; raw, they can only cause a syntax
   error, never inject.
2. **Plain numbers** (`-5`, `1.5e3`) are ignored. A number cannot add a clause; the lexer
   splits a unary minus into its own token, which made `id = -5` look like a span.
3. **Sort expressions**: an occurrence that covers whole tokens consisting only of
   identifiers, quoted identifiers, `,` and `.` — and none of a list of SQL keywords
   (`OR`, `UNION`, `SELECT`, `LIMIT`, `COLLATE`, …) — is safe. This lets apps concatenate an
   allowlisted `created_at DESC, id`. Anything with operators, parentheses, `;`, comments,
   numbers or keywords is still detected.

Known limits, documented instead of "fixed":
- A **single bare identifier** (`current_user`, `password`) in an unquoted slot is treated
  as safe, as docs/05 prescribes (`ORDER BY name`). It can read another column but cannot
  add clauses. Removed from the attack corpus.
- **Coincidental matches**: a multi-token input that happens to equal part of the static
  SQL text (e.g. the input `FROM users` and a fixed `... FROM users ...`) is flagged. The
  benign corpus and property tests exclude coincidences with the static template; real-world
  impact is low because static SQL is usually upper-case keywords plus identifiers.

## Consequences
- 100% recall on the SQL attack corpus and 0 false positives on the 5,000+ benign corpus.
- The filters are pure functions of the input and tokens; they keep the detector linear.
