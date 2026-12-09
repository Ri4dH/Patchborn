import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Writes a file map into `dir`. */
export function writeTree(dir: string, files: Record<string, string>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

/** Unified diff (real git) from `before` to `before` overlaid with `after` (null deletes). */
export function gitDiff(
  before: Record<string, string>,
  after: Record<string, string | null>,
): string {
  const dir = mkdtempSync(join(tmpdir(), "pb-eval-diff-"));
  try {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("config", "user.email", "eval@example.test");
    git("config", "user.name", "eval");
    writeTree(dir, before);
    git("add", "-A");
    git("commit", "-qm", "base", "--allow-empty");
    for (const [p, c] of Object.entries(after)) {
      if (c === null) rmSync(join(dir, p));
      else writeTree(dir, { [p]: c });
    }
    git("add", "-A");
    return git("diff", "--cached", "--no-color");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
