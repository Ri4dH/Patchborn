# ADR-0008: Path traversal matching after path normalization

- Status: accepted
- Date: 2026-12-08

## Context
docs/05 detects path traversal when "an input occurrence in the path contains a `..`
segment". Most apps build paths with `path.join(base, input)` or `path.resolve`, which
normalize `..` away before `fs` sees the path: `join("/app/uploads", "../private/x")` is
`/app/private/x`, which no longer contains the input verbatim. The vulnerable example app
does exactly this, so the literal rule would miss the most common real-world pattern.

## Decision
`packages/sdk-node/src/detectors/path.ts`:
1. Verbatim occurrence: `..` segment → `PATH_ESCAPE`; NUL byte → `PATH_NUL`; absolute input
   that the path starts with → `PATH_ABSOLUTE` (as docs/05).
2. **Normalized occurrence**: when an input contains a `..` segment but does not occur
   verbatim, normalize it (POSIX rules) and strip the leading `../` segments; if the
   remaining tail (e.g. `private/x`) occurs in the path after a `/`, report `PATH_ESCAPE`.
3. Severity `critical` when the resolved path matches the sensitive list, else `high`.
4. Inputs of one safe segment (`^[\w.-]+$`, except `..`) and inputs shorter than 2 chars
   are skipped.

Wrapping `path.join`/`path.resolve` themselves was rejected: they are pure, extremely hot
functions used by module loading and frameworks.

Known limit: an input that is only a `..` chain (`../../`) leaves no tail after
normalization, so it is detected only when concatenated verbatim.

## Consequences
- The example's `fs.readFile(path.join(uploadDir, name))` traversal is detected and blocked.
- A request containing `../x` whose handler reads an unrelated file ending in `/x` would be
  flagged; the input still carried a traversal attempt, so this is acceptable.
