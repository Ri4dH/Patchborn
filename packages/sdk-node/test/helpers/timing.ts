/**
 * Wall-clock limit for "linear time on 64 KB adversarial input" checks. 20 ms locally; shared
 * CI runners are 2–3× slower and run test files in parallel, so they get 100 ms. Super-linear
 * (catastrophic) behavior on 64 KB takes seconds and still fails either way; the performance
 * budget itself is enforced by `pnpm bench`.
 */
export const LINEAR_TIME_LIMIT_MS = process.env.CI ? 100 : 20;
