# ADR-0035: 25% latency tolerance on GitHub's shared runners

## Context
Since 52bf11f, `pnpm bench` runs on every push to main, on Node 22 and 24. Its first runs on
GitHub's shared `ubuntu-latest` runners failed one budget: the 8 KB full-tokenization sink call
(budget 200 µs p99, failing above 220 µs with the 10% CI tolerance from docs/11).

| Run | Node | p50 | p99 |
|-----|------|-----|-----|
| single round | 22 | 92 µs | 256 µs |
| single round | 24 | 69 µs | 220.2 µs |
| best of 3 rounds | 22 | – | passed |
| best of 3 rounds | 24 | 66 µs | 221 µs |

The same benchmark on a developer Mac (Node 24, best of 3) gives a p99 of 101–104 µs. A
single round there ranged from 112 to 270 µs. The tail comes from runner noise and GC pauses.
No hot-path code changed since the last green run.

## Decision
The budgets in docs/04 stay as they are and remain the reference numbers. Latency checks
allow **10% tolerance on reference hardware and 25% when `GITHUB_ACTIONS=true`**
(`LATENCY_TOLERANCE` in `packages/sdk-node/bench/sampler.ts`). Each latency p99 is the best
of 3 sampling rounds. The retained-memory budget keeps 10% everywhere, because it isn't
affected by runner noise.

## Consequences
On shared runners the 8 KB check fails above 250 µs, so CI catches regressions of roughly
25% or more on that path, not 10%. Smaller regressions show up in the bench JSON report and
on reference hardware. If dedicated or larger runners are used later, the CI tolerance can
go back to 10%.
