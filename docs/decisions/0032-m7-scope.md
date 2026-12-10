# ADR-0032: M7 scope — what is built now and what waits

- Status: accepted
- Date: 2026-12-09

## Context
docs/12 M7 ("Later") lists: a deterministic self-hosted verification runner; a Managed
Agents `self_hosted` environment for customers whose code must stay in their cloud; a
Python SDK (FastAPI/Django); GitLab; SOC 2. There are no task IDs or acceptance criteria.
The maintainer asked for the whole roadmap and for open questions to be decided by docs/01
(the loop is the product) and docs/09 (security).

## Decision
Built now:
1. **Deterministic verification runner** (`DockerVerifier`, `VERIFY_RUNNER=docker`). The
   verifier agent only runs a fixed script, so a locked-down local container runs the
   same `verify.sh` and gives the same result files: cheaper, faster, deterministic.
   Container: no secrets, all capabilities dropped, no-new-privileges, pids/memory/CPU
   limits, caller's UID, timeout. Clone happens on the host with the read-only token in
   git's environment, and the remote is removed. **Operational rule:** run it only on a
   dedicated worker VM without cloud credentials or metadata access, because customer test
   code runs there with outbound network (package installs). Fly machines cannot run
   Docker, so the default stays `agent`.
2. **Wrapper fuzz harness** (production-readiness criterion in docs/12, not M7). Every sink wrapper runs
   over recording fakes with random arguments, request contexts and modes. 30 s in CI;
   `FUZZ_SECONDS=86400 pnpm --filter @patchborn/node fuzz` for the 24 h run.

Deferred, with reasons:
- **`self_hosted` Managed Agents environment:** needs a customer's infrastructure and an
  enterprise contract; the `FixRunner` interface already isolates where agents run, so it
  is an `agents/environments/*.yaml` plus a per-org environment id when a customer asks.
- **Python SDK:** a second SDK with its own hooks, lexers reuse and compat matrix. It
  should follow interest from Node users (docs/01: focus).
- **GitLab:** a second VCS integration (OAuth app, MR API, webhooks) behind the
  `GitHubApp` shape; build when customers ask.
- **SOC 2:** a process (Vanta/Drata, policies, evidence), not code. The monthly report
  and `docs/security-checklist.md` are inputs to it.

## Consequences
- The roadmap is complete as code; deferred items are listed in the final report.
