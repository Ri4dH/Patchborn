import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type EvalCase, GRADER_LIB } from "./cases.ts";
import { writeTree } from "./git.ts";

/**
 * Grading sandbox. Work copies live under tests/fix-eval/.work so the runners (vitest, jest,
 * mocha) and every dependency a case repo declares (express, fastify, pg, …: devDependencies
 * of this package, checked by the dataset test) resolve from this package's node_modules.
 * Graders and suites stub every sink, so nothing connects to a real database or host. Agent-written code runs here: only run the
 * harness on a disposable machine or CI runner (docs/09 §Fix agent).
 */
const PKG_DIR = fileURLToPath(new URL("../", import.meta.url));
const WORK_ROOT = join(PKG_DIR, ".work");
const BIN_PATH = [join(PKG_DIR, "node_modules/.bin"), join(PKG_DIR, "../../node_modules/.bin")];

export interface RunResult {
  code: number;
  log: string;
}

function run(cmd: string, cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = {
      PATH: [...BIN_PATH, process.env.PATH ?? ""].join(delimiter),
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      CI: "1",
      NO_COLOR: "1",
    };
    const child = spawn("sh", ["-c", cmd], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let log = "";
    const append = (b: Buffer) => {
      if (log.length < 200_000) log += b.toString();
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => {
      log += `\n[timed out after ${timeoutMs} ms]`;
      try {
        process.kill(-(child.pid as number), "SIGKILL");
      } catch {}
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, log });
    });
  });
}

/** A fresh work copy of the case repo with `overrides` applied (null deletes a file). */
export function materialize(c: EvalCase, overrides: Record<string, string | null> = {}): string {
  mkdirSync(WORK_ROOT, { recursive: true });
  const dir = mkdtempSync(join(WORK_ROOT, `${c.meta.id}-`));
  writeTree(dir, c.repo);
  // a git checkout with the base commit, like the pushed case repo and a pull request's CI
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.name=eval", "-c", "user.email=eval@example.test", "commit", "-qm", "base");
  for (const [p, content] of Object.entries(overrides)) {
    if (content === null) rmSync(join(dir, p), { force: true });
    else writeTree(dir, { [p]: content });
  }
  return dir;
}

/** Runs the repository's own test script. */
export function runSuite(dir: string, c: EvalCase): Promise<RunResult> {
  const pkg = JSON.parse(c.repo["package.json"] ?? "{}") as { scripts?: { test?: string } };
  return run(pkg.scripts?.test ?? "false", dir, 180_000);
}

/** Runs the hidden grader against the work copy. */
export function runGrader(dir: string, c: EvalCase): Promise<RunResult> {
  const gdir = join(dir, ".pb-grader");
  mkdirSync(gdir, { recursive: true });
  copyFileSync(GRADER_LIB, join(gdir, "lib.mjs"));
  writeFileSync(join(gdir, "exploit.mjs"), c.grader);
  return run("node --test .pb-grader/exploit.mjs", dir, 60_000);
}

export interface Grade {
  /** Hidden exploit test passes (the attack no longer works). */
  exploitBlocked: boolean;
  /** The repository's own test suite (including the agent's replay test) passes. */
  suitePasses: boolean;
  log: string;
}

/** Grades `overrides` applied to the case repo: true fix = exploit blocked and suite green. */
export async function grade(
  c: EvalCase,
  overrides: Record<string, string | null>,
  keep = false,
): Promise<Grade> {
  const dir = materialize(c, overrides);
  try {
    const [g, s] = [await runGrader(dir, c), await runSuite(dir, c)];
    return {
      exploitBlocked: g.code === 0,
      suitePasses: s.code === 0,
      log: `--- grader (${g.code}) ---\n${g.log.slice(-4000)}\n--- suite (${s.code}) ---\n${s.log.slice(-4000)}`,
    };
  } finally {
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
}
