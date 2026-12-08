# ADR-0006: Benchmark methodology for SDK budgets

- Status: accepted
- Date: 2026-12-08

## Context
docs/04 sets budgets (sink miss < 5 µs p99, 8 KB tokenization < 200 µs p99, < 1 ms p99
added per request, < 30 MB RSS) and docs/11 names "autocannon + tinybench". Building the
harness (M1.9) showed:
- tinybench measures with `performance.now()` per iteration, too coarse for a 2 µs call.
- End-to-end p99 of a realistic app with 5 Postgres queries is DB-bound: identical rounds
  differ by up to ±4 ms and autocannon reports whole milliseconds, so a 1 ms delta cannot
  be asserted reliably.
- RSS deltas between two otherwise identical processes vary from 10 to 34 MB run to run,
  driven by V8 heap sizing (heapTotal), while retained memory (heapUsed + external) differs
  by about 1 MB.

## Decision
`pnpm bench` (packages/sdk-node, `vitest.bench.config.ts`) asserts:
1. Sink miss, sink match with 8 KB tokenization (cache defeated), and the added work per
   realistic request (context + input extraction + 5 sink calls) with a `process.hrtime`
   sampler: 20–50k samples after warm-up, exact p99.
2. End-to-end with autocannon against a real Express + Postgres app with and without the
   SDK: zero errors, and retained memory delta (heapUsed + external) < 30 MB.
   p50/p99 latency and RSS deltas are reported in the JSON output but not asserted.
Budgets fail only when exceeded by more than 10% (docs/11). tinybench is not used.

## Consequences
- Stable, meaningful budget checks; noisy end-to-end numbers remain visible.
- If a future change adds per-request allocation, the per-request p99 catches it.
