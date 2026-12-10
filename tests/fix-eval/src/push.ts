/**
 * Pushes each dataset case as its own private GitHub repository so live sessions can mount it
 * (Managed Agents github_repository resources need a real repo). Creates repos with the `gh`
 * CLI under your own login, generates package-lock.json (the verifier runs `npm ci`), and
 * pushes `main`. Dry run unless --yes.
 *
 *   pnpm --filter fix-eval eval:push -- --owner my-eval-org [--yes]
 *
 * Then install the GitHub App on that org (contents: read is enough for the eval) and set
 * FIX_EVAL_OWNER / FIX_EVAL_INSTALLATION_ID.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadCases } from "./cases.ts";
import { writeTree } from "./git.ts";

// pnpm 11 forwards a literal "--" (`pnpm eval -- --cases x`): drop it before parsing
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === "--" ? argv.slice(1) : argv,
  options: {
    owner: { type: "string" },
    yes: { type: "boolean", default: false },
    cases: { type: "string" },
  },
});
if (!values.owner || !/^[A-Za-z0-9-]{1,39}$/.test(values.owner)) {
  console.error("usage: eval:push -- --owner <github org> [--yes]");
  process.exit(2);
}
const owner = values.owner;
for (const c of loadCases(values.cases?.split(","))) {
  const full = `${owner}/${c.meta.id}`;
  if (!values.yes) {
    console.log(
      `would create private repo ${full} and push ${Object.keys(c.repo).length} files + package-lock.json`,
    );
    continue;
  }
  const dir = mkdtempSync(join(tmpdir(), "pb-eval-push-"));
  try {
    const sh = (cmd: string, args: string[]) =>
      execFileSync(cmd, args, { cwd: dir, stdio: "inherit" });
    writeTree(dir, c.repo);
    sh("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"]);
    sh("git", ["init", "-q", "-b", "main"]);
    sh("git", ["add", "-A"]);
    sh("git", [
      "-c",
      "user.name=fix-eval",
      "-c",
      "user.email=fix-eval@example.invalid",
      "commit",
      "-qm",
      `eval case ${c.meta.id}`,
    ]);
    sh("gh", ["repo", "create", full, "--private", "--source", ".", "--push"]);
    console.log(`pushed ${full}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
