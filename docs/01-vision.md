# 01 — Vision

## One sentence

**Patchborn explores self-defending web apps: it blocks attacks inside the running code,
then writes, tests and proposes the code fix itself.**

Patchborn is an open-source research and portfolio project (MIT). It is experimental and
not production-hardened; see the README for status and known limitations.

### The name
**Patchborn**: software that is *born patched*. Every attack it sees becomes a patch: first
a virtual patch that blocks the attack in seconds, then a real code patch delivered as a
pull request.

## The problem

1. **More code is written quickly, often with AI help, and some of it is insecure.**
   Injection bugs (SQL, shell, path traversal, SSRF) keep shipping.
2. **The time from "bug shipped" to "bug exploited" keeps shrinking.**
3. **Existing tools rarely close the loop.**
   - Scanners (SAST/DAST/SCA) produce long lists of *possible* issues that are easy to ignore.
   - Firewalls (WAF, in-app firewalls) block attacks but do not fix the root cause.
   - Pre-commit "self-healing" tools fix code without learning from real attacks.
4. **Small teams rarely have a security engineer** to triage findings.

## The insight

An SDK running *inside* the app sees the exact moment user input changes the meaning of a
dangerous operation (a SQL query, shell command, file path, outbound URL). That gives:

- **Proof, not guesses.** A detection carries the real payload, the route, and the exact
  stack frame.
- **A precise fix target.** The file and line are known.
- **A built-in test oracle.** The same detector that fired at runtime can assert, in a
  regression test, that the fix works.

Combine that with an AI agent that can write and verify code, and the loop closes:

```
 attack hits the app ──► SDK blocks it ──► incident ──► fix agent writes patch + replay test
        ▲                                                           │
        │                                                verified in a sandbox
        │                                                           ▼
 virtual patch lifted ◄── fix deployed & quiet ◄──── a human merges the PR
```

## Who it is for

- Developers who want to see how runtime protection and AI-written fixes can work
  together, and try it on their own Node.js apps.
- Anyone studying in-process detection (lexer-based SQL/shell analysis, SSRF connect-time
  guards), fail-open instrumentation, or guardrails for code-writing agents.

## Project principles (binding)

1. **Fail open, always.** Patchborn must never be the reason the host app is down or slow.
   Internal errors → pass through.
2. **Prove, don't claim.** Every incident shows evidence. Every fix PR includes a test that
   fails before and passes after. Every "resolved" status is backed by deployment evidence.
3. **Humans merge.** The agent proposes; it never merges or deploys.
4. **Least privilege everywhere.** The SDK reads only what it needs; the agent never holds
   write credentials; the cloud can only send declarative config.
5. **Two-line install.** If setup takes more than 5 minutes, it is a bug.
6. **Quiet by default.** Alert only on things that need a human. Default mode is
   `monitor` for 7 days, then suggest `block`.
7. **Developer-first.** Docs, CLI and PR descriptions are written for developers, not for
   security teams. No jargon without explanation.

## Related work

| Project | What it does | How Patchborn differs |
|---------|--------------|-----------------------|
| Aikido Zen | Open-source in-app firewall for Node.js and other runtimes; AutoFix is a separate, scanner-driven product | Runtime detections drive the fix, in one loop |
| Contrast Security | Commercial IAST/RASP instrumentation | Smaller scope; adds agent-written, verified fix PRs |
| Kodem | Runtime-aware application security platform | Open source; focuses on the block → fix → verify loop |
| Data Theorem | Commercial API and application security testing | In-process detection plus fixes, not external testing |

These are mature products; Patchborn is an experiment. The comparison only explains the
idea.

## Directions

- More runtimes (Python, Go) and frameworks.
- Authorization flaws (IDOR) learned from route behavior.
- Better guardrails for agent-written patches, measured with the eval harness
  (`tests/fix-eval`).

## Health metrics (for the demo and the eval)

| Metric | Target |
|--------|--------|
| Time from install to first heartbeat | < 5 min |
| Detection → verified PR opened | < 30 min |
| True-fix rate on the eval set | ≥ 60% for supported classes |
| False positives on the benign corpora | 0 |
| SDK p99 added latency per request | < 1 ms |
