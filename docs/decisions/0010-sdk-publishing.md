# ADR-0010: SDK publishing, license and versioning

- Status: accepted (license to be confirmed by the maintainer)
- Date: 2026-12-08

## Context
M2.5 asks to publish `@patchborn/node@0.x` to npm under a beta tag with provenance. The
maintainer's standing instruction is to never publish or push without explicit approval, and
docs/09 T1 requires trusted publishing with provenance from GitHub Actions only, a manual
approval step and minimal dependencies. The docs do not name a license.

## Decision
- **Everything is prepared, nothing is published.** `packages/sdk-node` is publishable
  (`0.1.0-beta.0`, `publishConfig: { access: public, provenance: true, tag: beta }`,
  `files: dist, README.md, LICENSE`, CJS + ESM type declarations).
- `pnpm --filter @patchborn/node pack:verify` (`scripts/verify-sdk-pack.mjs`) packs the
  exact tarball `npm publish` would upload, checks its contents (only dist/README/LICENSE,
  runtime deps exactly `require-in-the-middle` + `import-in-the-middle`, no `workspace:`
  leak), installs it with plain npm into a fresh project and runs the README quickstart in
  ESM and CJS: benign 200, attack 403. It must finish in < 5 minutes (it takes ~5 s).
- `.github/workflows/release-sdk.yml`: `workflow_dispatch` only, `npm-publish` environment
  (required reviewers), npm trusted publishing over OIDC (`id-token: write`, no stored npm
  token), runs lint/build/tests/pack:verify before `pnpm publish --provenance`.
- **License: MIT** for the published SDK (and later `@patchborn/testing`), like most
  monitoring/security agents installed into customer apps; the cloud, worker and dashboard
  stay unpublished and private. The maintainer should confirm before the first publish.

## Consequences
- The self-hosting guide (docs/self-hosting.md) includes: create the npm org `@patchborn`, configure the trusted
  publisher (GitHub repo + `release-sdk.yml` + environment `npm-publish`), add required
  reviewers to the environment, then run the workflow.
