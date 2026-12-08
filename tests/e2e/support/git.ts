import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A unified diff produced by real git from `before` → `after` file maps. */
export function gitDiffFiles(
  before: Record<string, string>,
  after: Record<string, string | null>,
): string {
  const dir = mkdtempSync(join(tmpdir(), "pb-diff-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  const write = (p: string, c: string) => {
    execFileSync("mkdir", ["-p", join(dir, p, "..")]);
    writeFileSync(join(dir, p), c);
  };
  for (const [p, c] of Object.entries(before)) write(p, c);
  git("add", "-A");
  git("commit", "-qm", "base", "--allow-empty");
  for (const [p, c] of Object.entries(after)) {
    if (c === null) rmSync(join(dir, p));
    else write(p, c);
  }
  git("add", "-A");
  return git("diff", "--cached", "--no-color");
}
