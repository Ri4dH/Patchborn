# ADR-0001: Stack and monorepo

- Status: accepted
- Date: 2026-12-08

## Context
CLAUDE.md §Stack and docs/03 fix the technology choices: TypeScript strict, Node 22/24
LTS, pnpm workspaces + Turborepo, Vitest, Biome, tsup, Zod, and so on. Scaffolding M0 on
2026-12-08 exposed a few version-level problems that the docs don't cover. Decisions
recorded in ADRs are binding, like the docs.

## Decision
1. **Monorepo layout** as in docs/03. Workspace globs: `packages/*`, `apps/*`,
   `examples/*`, `tests/e2e`. `tests/e2e` is a private workspace package so that it gets its
   own dependencies (testcontainers) and Turborepo builds the example app first.
2. **pnpm 11.29.0**, pinned via `packageManager`. pnpm 12 (current `latest`) can't be
   launched by the Corepack 0.34 bundled with Node 24: it looks for `bin/pnpm.cjs`, which
   pnpm 12 no longer ships. Pinning 11.29.0 makes `pnpm` work through the stock Corepack
   shim without changing global installs. Revisit when Node bundles a newer Corepack.
3. **TypeScript 6.0.3**, not 7.x. TypeScript 7 (the Go-native compiler) ships no
   compiler API, and tsup's declaration bundler (rollup-plugin-dts) needs one. A single
   compiler for type-checking and `.d.ts` emit avoids two compilers disagreeing. Revisit
   when tsup supports TypeScript 7.
4. **Exact version pins** for every dependency (`savePrefix: ""`), with a committed lockfile and
   `--frozen-lockfile` in CI. GitHub Actions are pinned to commit SHAs (docs/09 T1).
5. **Dependency lifecycle scripts are denied** (`allowBuilds` in `pnpm-workspace.yaml`).
   Every package that ships one is listed explicitly. None are needed: esbuild gets its
   binary through optional dependencies, and ssh2/cpu-features (pulled in by
   testcontainers) work without their native add-ons.
6. **Node engines `^22.18.0 || ^24.11.0`**: the minimums required by tsup 9 and
   Vitest 5. CI runs unit tests on both 22 and 24.
7. **`@patchborn/shared` has two entries.** The root entry (brand, enums, fingerprint,
   canonical JSON, redaction) is Zod-free, so the SDK can bundle it and keep its only
   runtime dependencies `require-in-the-middle` and `import-in-the-middle` (invariant 2).
   Zod schemas are in `@patchborn/shared/schemas`. Types can be imported from there with
   `import type`, which is erased at build time.
8. **Biome formats and lints code but not Markdown.** The docs are hand-written
   source of truth and must not be reflowed by a tool.
9. **The example app is TypeScript compiled with `tsc` plus source maps**, like a typical
   customer app. That lets M1.7 check that stack frames resolve to `.ts` lines.
10. **E2E databases**: `docker-compose.yml` for manual demos, testcontainers for the
    automated suite. Both use the same init SQL, password-less, bound to localhost. No
    credentials live in the repo.

## Consequences
- Contributors need only Node 22.18+/24.11+ with the bundled Corepack, plus Docker for
  e2e/integration tests.
- Upgrading pnpm to 12 or TypeScript to 7 is a deliberate future change. Each needs a short
  ADR update once the blocker is gone.
- A new dependency that needs an install script fails `pnpm install` until it is reviewed
  and added to `allowBuilds`.
