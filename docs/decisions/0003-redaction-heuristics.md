# ADR-0003: Redaction heuristics and named credential formats

- Status: accepted (approved by the maintainer, 2026-12-08)
- Date: 2026-12-08

## Context
docs/09 says "long hex/base64 (≥ 32 chars) → `[secret]`" but not how to tell a base64
secret from a long path, slug or identifier. Masking every 32-char run would erase attack
evidence (path traversal payloads, SQL fragments) that the product needs to prove a
detection. Masking too little leaks credentials. Some credentials are also shorter than 32
characters or would pass an entropy heuristic.

## Decision
`packages/shared/src/redact.ts` applies, in order:
1. **PEM private-key blocks** → `[private-key]`. An unterminated block (snippet cut in the
   middle of a key) is masked to the end of the text.
2. **Named credential prefixes** → `[secret]`, independent of length or entropy, and
   swallowing the rest of the token run so no tail stays readable: AWS access key ids
   (`AKIA`, `ASIA`, …), GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`,
   `github_pat_`), Stripe keys (`sk_/rk_/pk_` + `live_/test_`, `whsec_`), Slack tokens
   (`xox?-`), and our own SDK tokens (prefixes from `brand.ts`).
3. JWTs → `[jwt]`; `password/passwd/token/api_key/secret` key-value pairs → `[redacted]`;
   emails → `e***@d***.tld`; Luhn-valid card numbers → `[card]`.
4. **Entropy heuristic** for runs of ≥ 32 base64/base64url characters. A run is a secret if
   it is all hex, or mixes upper case, lower case and digits, or is lower case with digits
   and contains no `/` (base64url tokens). Runs without digits (words, slugs, paths) stay
   readable.

## Consequences
- Attack evidence like `../../etc/passwd`, `' OR 1=1 --` and long digit-free paths
  survives; credentials in the listed formats never do.
- Some benign values are masked (e.g. a 32+ char slug containing digits). That errs on the
  privacy side, as docs/09 requires.
- Redaction stays idempotent and linear-time; property tests cover both. Test credentials
  are assembled at runtime so no credential-shaped literal is committed.
