#!/usr/bin/env node
// Re-verifies every recorded demo fix (apps/worker/demo/fixes, ADR-0033) the way the verifier
// does: in a scratch copy of examples/vulnerable-express, the replay test must FAIL on the
// vulnerable code and PASS once the whole patch is applied; the project must still typecheck.
//   node scripts/demo/check-recorded-fixes.mjs
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const example = join(root, "examples/vulnerable-express");
const fixes = join(root, "apps/worker/demo/fixes");
const index = JSON.parse(readFileSync(join(fixes, "index.json"), "utf8"));
const run = (cwd, cmd, args) => {
  try {
    execFileSync(cmd, args, { cwd, stdio: "pipe" });
    return 0;
  } catch (e) {
    return e.status ?? 1;
  }
};

let failures = 0;
for (const [id, fix] of Object.entries(index)) {
  // same layout as the repo, so tsconfig's "../../tsconfig.base.json" resolves
  const scratch = mkdtempSync(join(tmpdir(), `pb-fix-${id}-`));
  const dir = join(scratch, "examples/app");
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, "tsconfig.base.json"), join(scratch, "tsconfig.base.json"));
  symlinkSync(join(root, "node_modules"), join(scratch, "node_modules")); // @types/node
  try {
    for (const f of ["src", "test", "uploads", "private", "package.json", "tsconfig.json"])
      cpSync(join(example, f), join(dir, f), { recursive: true });
    symlinkSync(join(example, "node_modules"), join(dir, "node_modules"));
    const patch = join(fixes, `${id}.patch`);
    const vitest = join(example, "node_modules/.bin/vitest");
    // 1. only the test part of the patch: the replay test must fail on the vulnerable code
    const testOnly = run(dir, "git", ["apply", `--include=${fix.testFile}`, patch]);
    const before = run(dir, vitest, ["run", fix.testFile]);
    run(dir, "git", ["apply", "-R", `--include=${fix.testFile}`, patch]);
    // 2. the whole patch: the replay test passes and the project typechecks
    const applied = run(dir, "git", ["apply", patch]);
    const after = run(dir, vitest, ["run", fix.testFile]);
    const tsc = run(dir, join(root, "node_modules/.bin/tsc"), ["-p", "tsconfig.json", "--noEmit"]);
    const ok = testOnly === 0 && before !== 0 && applied === 0 && after === 0 && tsc === 0;
    if (!ok) failures++;
    console.log(
      `${ok ? "✓" : "✗"} ${id.padEnd(12)} before: ${before === 0 ? "pass (bad)" : "fail"} · after: ${after === 0 ? "pass" : "FAIL"} · typecheck: ${tsc === 0 ? "ok" : "FAIL"}`,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
process.exit(failures === 0 ? 0 : 1);
