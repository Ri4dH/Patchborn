# Security policy

Patchborn is an **experimental** security project, not production-hardened. Still, we take
reports seriously, especially bypasses of the SDK's detectors, of fail-open behavior, or of
the fix agent's patch validation.

## Reporting a vulnerability

Use **GitHub private vulnerability reporting**: on this repository, go to
**Security → Report a vulnerability**. Please do not open a public issue or pull request
for a vulnerability.

Include:
- what is affected (package, file, version or commit),
- steps or a minimal proof of concept,
- the impact you expect.

This is a spare-time project: expect an acknowledgement within about a week. There is no
bug bounty.

## Scope

In scope:
- Detector bypasses in `@patchborn/node` for a supported class (SQL, shell, path traversal,
  SSRF, NoSQL) on a supported sink.
- The SDK crashing, hanging or slowing the host app (fail-open violations).
- Data the SDK sends beyond the redacted snippet (bodies, cookies, headers, secrets).
- Cross-tenant data access in the API (RLS / org scoping).
- Ways for an agent-written patch to pass validation with malicious content, or for an
  attack payload to steer the fix agent (prompt injection).
- Signature bypasses (SDK config, GitHub/Stripe/Slack webhooks).

Out of scope:
- `examples/vulnerable-express` is **intentionally vulnerable**. Its vulnerabilities are the
  point.
- Demo mode (`DEMO_MODE=true`): public login and generated secrets by design. It must never
  be exposed to a network.
- Known limitations listed in the README.
