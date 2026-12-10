# Roadmap

Patchborn is experimental. This is a list of directions, not promises. The design docs
(`docs/12-roadmap.md`) hold the original milestone plan and its acceptance criteria.

## Next
- **Production hardening.** Close the gaps in README § Known limitations: memory (RSS)
  overhead, a long fuzz run, a real-world fix-agent eval run with published numbers.
- **More sinks and frameworks.** SQLite (`better-sqlite3`), Prisma raw queries, Koa and
  Hono adapters.
- **Authorization flaws (IDOR)** learned from route behavior (docs/01 § Directions).
- **More runtimes.** A Python SDK (FastAPI/Django), which needs its own design doc first.
- **GitLab** as a code host for fix PRs.

## Good first issues

Small, self-contained tasks. Each one needs tests; see CONTRIBUTING.md.

- **More benign test vectors.** Add real-world benign inputs to `tests/corpora/*/benign`
  (names with apostrophes, Markdown, file names with dots, URLs with odd ports). Every
  vector that is wrongly flagged is a bug report in itself.
- **`pnpm demo:attack --json`.** Machine-readable output for the attack script
  (`scripts/demo/attack.ts`).
- **Dashboard: filter incidents** by detector and status on the app overview page.
- **Dashboard: dark mode** with Tailwind's `dark:` variants.
- **Copy-to-clipboard** for the proposed-fix diff on the incident page.
- **SDK debug output.** A clearer one-line summary of active sinks at startup with
  `PATCHBORN_DEBUG=true`.
- **Docs:** a "how detection works" page with diagrams of the SQL lexer approach
  (docs/05 is the source).
- **Example app:** a NoSQL (MongoDB) route plus an exploit in
  `tests/e2e/exploits/catalog.ts`, so the demo shows NoSQL injection too.
