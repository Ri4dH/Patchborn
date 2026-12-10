## What and why

<!-- One logical change. Link the issue if there is one. -->

## Checklist

- [ ] `pnpm lint`, `pnpm build` and `pnpm test` pass
- [ ] New code has tests (detectors: real test vectors, never mocks)
- [ ] SDK change: fail-open test for new wrappers, `pnpm bench` within budget
- [ ] Contract change: `docs/10-contracts.md` and `packages/shared` updated together
- [ ] Security-relevant: checked against `docs/09-security-and-privacy.md`
- [ ] No secrets, tokens or `.env` files (fixtures included)
