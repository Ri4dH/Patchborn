# ADR-0034: Memory budget is retained memory, not RSS

## Context
docs/04 set the SDK's memory budget at "< 30 MB RSS". The benchmarks measured +27.6–37 MB RSS
and the README listed it as an open question. A controlled measurement (2026-12, Node 24,
Express app, 3,000 requests, forced GC, three runs each) shows RSS cannot carry that budget:

| Run | RSS without SDK | RSS with SDK | heap+external without | heap+external with |
|-----|-----------------|--------------|-----------------------|--------------------|
| 1 | 177.2 MB | 200.3 MB | 16.7 MB | 19.1 MB |
| 2 | 209.6 MB | 218.8 MB | 16.7 MB | 19.1 MB |
| 3 | 207.4 MB | 208.6 MB | 16.7 MB | 19.2 MB |

RSS varies by ~30 MB between identical runs without the SDK (V8 heap sizing, code pages,
allocator behaviour), so the RSS delta (1–23 MB here) is mostly noise. Retained memory
(`heapUsed + external` after GC) is stable to 0.1 MB: the SDK keeps +2.4 MB.

## Decision
The budget is **retained memory (heapUsed + external after GC) < 30 MB**, measured by
`bench/http.bench.test.ts` and over hours by `soak/run.mjs` (heap must not grow after
warm-up). RSS is still reported in the benchmark output but is not a pass/fail gate.

## Consequences
The README's "memory (open question)" becomes a measured result. A real regression (a cache
or leak in the SDK) shows up in retained memory and in the soak test, which RSS would hide in
its noise. Hosts with strict RSS limits should measure their own app with and without the SDK.
