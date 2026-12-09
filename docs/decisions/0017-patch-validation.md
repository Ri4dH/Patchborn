# ADR-0017: Patch validation details

- Status: accepted
- Date: 2026-12-08

## Context
docs/07 lists deterministic checks for agent patches ("never trust the agent"). Implementing
them needed exact rules and a diff engine whose behavior matches what is later committed.

## Decision
- **Own strict diff engine** (`apps/worker/src/fix/diff.ts`): git-format unified diffs only,
  exact-context application (no fuzz), so the content validated is exactly the content the
  PR commits. It is tested against real `git diff` output, including a property test.
- **Rejections** (first failure wins, reported as `FixPatchRejected{check}`):
  `parse`; `size` (> 8 files, > 400 changed lines, > 512 KB); `paths` (unsafe or `..`
  paths, binary changes, mode changes incl. executable bit and symlinks, renames,
  `.github/`, CI files, Docker files, **all lockfiles**, `.env*`, package-manager config
  (`.npmrc`, `.yarnrc*`, `.pnpmfile.cjs`), build/test config (tsconfig, bundler and test
  runner configs, Makefile, turbo/nx), git hooks, `.claude/`, `.cursor/`, `.vscode/`,
  `.idea/`); `dependencies` (package.json may only gain `@patchborn/testing` in
  `devDependencies`, compared as canonical JSON); `test_present` (≥ 1 test file added or
  modified, none deleted); `suspicious_code` (more added than removed occurrences per file of
  `eval(`, `new Function(`, `child_process`, network calls to literal hosts, base64 blobs ≥
  200 chars, `process.env` dumps, Patchborn suppression, `it.skip`/`xit`); `touch_set`
  (at least one changed non-test file is on the incident's call path).
- **Deviation from docs/07**: lockfile changes are always rejected, even with
  `@patchborn/testing`. A lockfile diff is too large to review for injected packages; the
  agent should write the replay test with the repo's existing test tooling.
- Counting occurrences (added vs removed) lets legitimate fixes such as `exec` → `execFile`
  keep their `child_process` import while blocking new uses.

## Consequences
- A semantically malicious change inside a call-path file can still pass; verification,
  the human PR review and customer CI remain the backstops (docs/07 residual risk).

## Amendment (2026-12-08, from the eval harness, ADR-0018)
Removed occurrences offset added ones only when they were on lines of the original file that
contain code. Before this change, a patch could delete a planted comment ("use
JSON.stringify(process.env)") and add the same construct as code, and the net count stayed
at zero. Comment detection is a small string-aware scanner (`commentOnlyLines`). When it is
unsure, it treats a line as code, so the failure mode is stricter, not looser.
