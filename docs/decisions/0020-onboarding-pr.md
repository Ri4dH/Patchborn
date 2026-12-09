# ADR-0020: "Install it for me" onboarding PR

- Status: accepted
- Date: 2026-12-08

## Context
docs/02 F1: Patchborn opens a PR that adds the dependency, the register import and a README
note. A complete PR would also update the lockfile, which means running the customer's
package manager.

## Decision
- **No lockfile changes.** The worker never runs a package manager on customer code: that
  would execute customer-controlled resolution (private registries, arbitrary tarball URLs)
  inside our infrastructure (docs/09 T6). The PR body's first step is "run `<pm> install`
  on this branch and push". CI with a frozen lockfile fails until then, and the PR says so.
- **Load point, in order:** (1) a start script that launches `node`/`tsx` exactly once gets
  `--import @patchborn/node/register`; (2) otherwise the first line of `main` or a common
  entry file gets the import (ESM or CJS by file type and content, after a shebang or
  "use strict"); (3) otherwise the PR explains the one manual step. Next.js apps
  (`next start`) take path 3 until the Next adapter (M6).
- The dependency is `^<SDK_VERSION>`. `SDK_VERSION` lives in `packages/shared` and a test
  keeps it equal to the SDK's package.json.
- Admins only. One PR per app (`apps.onboarding_pr_url`); the job is a singleton per app.
- New API error code `409 state_conflict` for actions not allowed in the resource's current
  state (no repository connected, fix for a resolved incident). docs/10 and
  `packages/shared` are updated together.

## Consequences
- Customers do one extra command (the install) before merging. The alternative (a sandbox
  that runs the package manager) can come later with the Managed Agents environment if
  users ask.
