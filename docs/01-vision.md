# 01 — Vision

## One sentence

**Patchborn makes web apps that heal themselves: it blocks attacks inside the running code,
then writes, tests and proposes the code fix itself.**

Tagline: *"Your app gets attacked, blocks it, and fixes itself before you wake up."*

### The name
**Patchborn**: software that is *born patched*. Every attack it sees becomes a patch: first
a virtual patch that blocks the attack in seconds, then a real code patch delivered as a
pull request. The name says what the product does and describes the long-term goal,
self-defending software.

### Brand assets to secure (founder checklist)
- [ ] Domain `patchborn.io` (free as of 2026-12-08); `patchborn.com` is registered by
      someone else (since 2017). Consider `getpatchborn.com` as a backup.
- [ ] npm: package `patchborn` and org scope `@patchborn`
- [ ] GitHub organization `patchborn`
- [ ] USPTO trademark application, classes 9 (downloadable software) and 42 (SaaS)
- [ ] Social handles (X, LinkedIn, Bluesky)

## The problem

1. **Code is increasingly written by AI, and much of it is insecure.** Checkmarx's July
   2026 study found frontier models produce working code 83–95% of the time but only
   24–36% of it is both working *and* secure. AI app builders have shipped apps that leaked
   user data in 2025.
2. **Attackers got faster.** AI shortens the time from "bug shipped" to "bug exploited".
3. **Existing tools don't close the loop.**
   - Scanners (SAST/DAST/SCA) produce long lists of *possible* issues. Developers ignore them.
   - Firewalls (WAF, in-app firewalls) block attacks but never fix the root cause.
   - "Self-healing" products fix code before commit, but don't learn from real attacks.
4. **Small teams have no security engineer.** A security hire costs $150k+/year.

## The insight

An SDK running *inside* the app sees the exact moment user input changes the meaning of a
dangerous operation (a SQL query, shell command, file path, outbound URL). That gives us:

- **Proof, not guesses.** A detection carries the real payload, the route, and the exact
  stack frame. No false-positive backlog.
- **A precise fix target.** The file and line are known.
- **A built-in test oracle.** The same detector that fired in production can assert, in a
  regression test, that the fix works.

Combine that with an AI agent that can write and verify code, and the loop closes:

```
 attack hits prod ──► SDK blocks it ──► incident ──► fix agent writes patch + replay test
        ▲                                                         │
        │                                              verified in sandbox
        │                                                         ▼
 virtual patch lifted ◄── fix deployed & quiet ◄── human merges PR
```

## Who it is for (v1)

- **Primary:** startups and small software teams (1–50 engineers) shipping Node.js web apps
  fast, often with AI coding tools, without a security person.
- **Secondary:** indie developers / AI-builder users (free tier, growth engine).
- **Later:** mid-market teams needing compliance evidence (SOC 2) and multiple languages.

## Product principles (binding)

1. **Fail open, always.** Patchborn must never be the reason the customer's app is down or
   slow. Internal errors → pass through.
2. **Prove, don't claim.** Every incident shows evidence. Every fix PR includes a test that
   fails before and passes after. Every "resolved" status is backed by deployment evidence.
3. **Humans merge.** The agent proposes; it never merges or deploys.
4. **Least privilege everywhere.** The SDK reads only what it needs; the agent never holds
   write credentials; the cloud can only send declarative config.
5. **Two-line install.** If onboarding takes more than 5 minutes, it is a bug.
6. **Quiet by default.** Alert only on things that need a human. Default mode is
   `monitor` for 7 days, then suggest `block`.
7. **Developer-first.** Docs, CLI, PR descriptions are written for developers, not for
   security teams. No jargon without explanation.

## Positioning

| Them | What they do | Patchborn difference |
|------|--------------|---------------------|
| Aikido Zen | OSS in-app firewall; AutoFix is a separate, scanner-driven product | Runtime evidence drives the fix; one closed loop |
| Arcjet | Security SDK: bots, rate limits, attack blocking | We fix the code, not only block |
| Checkmarx self-healing | Find-fix-verify before commit | We learn from real production attacks |
| Datadog / Contrast | Enterprise runtime protection | Self-serve, priced for startups, auto-fix PRs |

**Moat over time:** a growing corpus of real attacks → replay tests → verified fixes per
framework/library. Every customer makes the detectors and the fix agent better.

## Long-term vision

- **Year 1:** Node.js (Express, Fastify, Next.js), top injection classes, fix PRs, virtual
  patches, staging self-attack.
- **Year 2:** Python (FastAPI, Django), Go; auth/access-control flaws (IDOR) via learned
  route behavior; AI-feature protection (prompt injection into tools/LLM calls).
- **Year 3:** "Security autopilot": apps that continuously attack themselves, fix
  themselves and produce audit-ready evidence — self-defending software.

## Business model

- Free: 1 app, detection + blocking.
- Pro: ~$99–299 / app / month — fix PRs, virtual patches, self-attack.
- Team: ~$1–3k / month — many apps, SSO, compliance report, Slack.
- Done-for-you onboarding: one-time setup fee.

## North-star and health metrics

| Metric | Target |
|--------|--------|
| Time from signup to first heartbeat | < 5 min (median) |
| Detection → verified PR opened | < 30 min (median) |
| Verified-fix rate (incidents with a verified PR) | > 70% for supported classes |
| PR merge rate | > 60% |
| False-positive rate on benign traffic | < 0.1% of requests flagged |
| SDK p99 added latency per request | < 1 ms |
| SDK-caused customer incidents | 0 |
