# Build log

Patchborn was built milestone by milestone by Claude Code from the design docs
(`docs/01`–`12`) and `CLAUDE.md`. After each milestone the agent wrote a report: what was
built, test and benchmark results, deviations and their ADRs, and open questions.

| Report | Milestone |
|--------|-----------|
| [M0](M0.md) | Repository, contracts, vulnerable example app, CI |
| [M1](M1.md) | SDK core: hooks, request context, SQL lexers and detector, pg/mysql2 sinks, benchmarks |
| [M2](M2.md) | Shell, path traversal and SSRF detectors; compat matrix; SDK packaging |
| [M3](M3.md) | Cloud MVP: database + RLS, API, grouping, auth, dashboard, email, deploy, kill switch |
| [M4](M4.md) | Fix agent: GitHub App, Managed Agents, bundle, patch validation, verification, PRs, eval |
| [M5](M5.md) | Onboarding PR, billing module, monthly report, docs, settings, hardening |
| [M6](M6.md) | Fastify/Next.js, self-attack, NoSQL, prompt and argument injection, Slack app |
| [FINAL](FINAL.md) | Summary of M0–M7 |
| [OPEN-SOURCE](OPEN-SOURCE.md) | Open-source release: audit, demo, security pass |

The project was first planned as a product. Some entries mention plans, pricing or a launch;
those parts were removed or made optional when it became an open-source project
(ADR-0033). The engineering record is unchanged.
