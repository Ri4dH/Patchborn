# 02 — Product Specification

## Personas

- **Dana, solo founder / indie dev.** Ships a Next.js or Express app built largely with
  Cursor/Claude Code. Knows "AI code may be insecure", has no time to learn AppSec.
  Wants: install in 2 minutes, never think about it, get a PR when something is wrong.
- **Sam, CTO at a 15-engineer startup.** Has enterprise prospects asking security
  questionnaires and a SOC 2 audit coming. Wants: evidence, control (monitor vs block),
  Slack alerts, monthly report, no noisy backlog.

## Core user flows

### F1 — Sign up and connect (target: < 5 minutes)
1. Sign in with GitHub.
2. Create an app: name, framework (auto-detected later), environment (`production`,
   `staging`).
3. Choose install path:
   - **"I'll install it"** — show token + two steps:
     ```bash
     npm install @patchborn/node
     # then start node with:  node --import @patchborn/node/register server.js
     # or first line of entry file:  import "@patchborn/node/register";
     # and set PATCHBORN_TOKEN=pb_live_xxx
     ```
   - **"Install it for me"** — install the GitHub App on the repo; Patchborn opens a PR that
     adds the dependency, the register import, and a README note on setting
     `PATCHBORN_TOKEN` in their hosting provider.
4. Dashboard waits for first heartbeat → shows **"Protected (monitor mode)"** with
   instance count, Node version, framework, git SHA.

### F2 — An attack is detected
1. SDK detects (monitor) or blocks (block mode / virtual patch) an attack.
2. Cloud groups detections into an **incident** by fingerprint (detector + code location +
   route).
3. Notification (email; Slack on Team): *"SQL injection attempt on `GET /api/users` reached
   `src/routes/users.ts:42`. Blocked. Fix in progress."*
4. Incident page shows: timeline, payload snippet (redacted), source (e.g.
   `query.sort`), stack trace (app frames), request count, IPs (hashed unless opted in),
   status.

### F3 — Fix PR
1. If the repo is connected and the plan includes auto-fix, the fix agent runs (§07).
2. On success a PR appears titled
   `fix(security): parameterize query in getUsers (SQL injection) [Patchborn]`.
3. PR body: what happened, evidence, why the fix is correct, the replay test, how it was
   verified, how to roll back.
4. Incident status: `fix_proposed`, with link to the PR.
5. On failure after 2 attempts: `needs_human` with the agent's analysis and a suggested
   manual fix.

### F4 — Resolution
1. PR merged (GitHub webhook) → `fix_merged`.
2. A heartbeat reports a deployed git SHA that contains the merge commit → `verifying`.
3. Quiet period (default 24h, configurable) with no detections for the fingerprint →
   `resolved`, virtual patch lifted.
4. Detection reappears after `resolved` → `reopened` (regression), virtual patch reapplied.

### F5 — Monthly report
PDF + web page per app: attacks blocked by class, incidents opened/resolved, mean time to
fix, open risks, protection coverage (instances reporting, mode), suitable as SOC 2 /
customer-questionnaire evidence.

### F6 — Settings
- Mode per detector: `off | monitor | block` (default `monitor` for the first 7 days, then a
  banner suggests `block`).
- Auto-shield: automatically create a virtual patch (block) for each new incident even in
  monitor mode (default **on**).
- Auto-fix: on/off; max concurrent fix jobs; quiet period.
- SSRF allowlist (hosts the app may call even when user-influenced).
- Ignore rules (mark incident as false positive → suppress fingerprint).
- Notifications: email, Slack webhook.
- Data: show/hide raw IPs; retention (30/90 days).

## Supported scope

### v1 (launch)
- Runtime: Node.js 22, 24. CJS and ESM.
- Frameworks: Express 4/5 (M1), plain `node:http` (M1), Fastify 4/5 (M6), Next.js App
  Router route handlers on Node runtime (M6).
- Detectors: SQL injection (`pg`, `mysql2`), shell injection (`child_process`), path
  traversal (`fs`, `fs/promises`), SSRF (`http`, `https`, global `fetch`/undici).
- Fix agent: TypeScript/JavaScript repos on GitHub, test runners vitest / jest / mocha /
  `node:test`.

### Later
NoSQL injection (MongoDB), prototype pollution, prompt-injection monitoring for
`@anthropic-ai/sdk` / `openai` calls, SSTI, XXE, open redirect, credential-stuffing
signals; Python and Go SDKs; GitLab.

### Explicit non-goals (v1)
Edge/CDN WAF, DDoS mitigation, bot management, client-side (browser) security, mobile,
dependency/CVE scanning, compliance automation beyond the monthly report, auto-merge,
auto-deploy.

## Plans and limits

| | Free | Pro | Team |
|---|---|---|---|
| Apps | 1 | per-app billing | up to 20 |
| Detection + blocking | ✓ | ✓ | ✓ |
| Virtual patches | ✓ | ✓ | ✓ |
| Fix PRs | 1/month (trial) | 20/app/month | 100/month pooled |
| Self-attack (staging) | – | ✓ | ✓ |
| Event retention | 7 days | 30 days | 90 days |
| Slack, SSO, monthly report | – | report | ✓ |

Limits are enforced in the cloud (`docs/06` §Plan enforcement), never in the SDK — the SDK
keeps protecting even if billing lapses (protection never silently turns off; dashboard
features do).

## Copy guidelines
- Plain language: "Someone tried to make your database run extra commands" before
  "SQL injection".
- Always say what Patchborn did ("Blocked", "Watched only"), what is next, and whether the
  user must act.
