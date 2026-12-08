import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildVerifySh, detectProject, type ProjectInfo } from "../src/fix/bundle/index.js";
import { decideVerdict, failingTests } from "../src/fix/verdict.js";

const ok = {
  "setup.code": "0",
  "install.code": "0",
  "install.log": "",
  "baseline.code": "0",
  "baseline.log": "ok",
  "apply-test.code": "0",
  "before.code": "1",
  "before.log": "fail",
  "apply.code": "0",
  "after-single.code": "0",
  "after.code": "0",
  "after.log": "ok",
};

describe("decideVerdict (M4.6)", () => {
  it("passes a real fix", () => {
    expect(decideVerdict(ok, "vitest")).toMatchObject({
      verdict: "pass",
      installOk: true,
      beforeCode: 1,
      afterCode: 0,
    });
  });

  it.each<[string, Record<string, string>, RegExp]>([
    [
      "replay test does not fail before the fix",
      { ...ok, "before.code": "0" },
      /passes without the fix/,
    ],
    [
      "replay test still fails after",
      { ...ok, "after-single.code": "1" },
      /still fails with the fix/,
    ],
    ["install failed", { ...ok, "install.code": "1" }, /install failed/],
    ["patch does not apply", { ...ok, "apply.code": "1" }, /does not apply/],
    [
      "missing results (verifier stopped early)",
      { ...ok, "after.code": undefined as unknown as string },
      /did not complete/,
    ],
    ["code without its log", { ...ok, "before.log": "" }, /missing before\.log/],
    [
      "fix breaks other tests",
      { ...ok, "after.code": "1", "after.log": " FAIL  test/other.test.ts > other works" },
      /breaks tests: test\/other\.test\.ts > other works/,
    ],
  ])("fails when %s", (_n, files, reason) => {
    const v = decideVerdict(
      Object.fromEntries(Object.entries(files).filter(([, x]) => x !== undefined)),
      "vitest",
    );
    expect(v.verdict).toBe("fail");
    expect(v.reason).toMatch(reason);
  });

  it("passes when only tests that failed at baseline still fail", () => {
    const flaky = " FAIL  test/flaky.test.ts > flaky";
    const v = decideVerdict(
      { ...ok, "baseline.code": "1", "baseline.log": flaky, "after.code": "1", "after.log": flaky },
      "vitest",
    );
    expect(v).toMatchObject({ verdict: "pass", baselineFailing: ["test/flaky.test.ts > flaky"] });
  });

  it("parses failing tests per runner", () => {
    expect(failingTests("jest", "  ● users › rejects injection\n")).toEqual([
      "users › rejects injection",
    ]);
    expect(failingTests("mocha", "  1) users\n       rejects injection:\n")).toEqual(["users"]);
    expect(failingTests("node-test", "not ok 2 - rejects injection\n")).toEqual([
      "rejects injection",
    ]);
    expect(failingTests("node-test", "✖ rejects injection (1.2ms)\n")).toEqual([
      "rejects injection",
    ]);
  });
});

/** Runs the generated verify.sh for real against a throwaway node:test repository. */
function runVerify(patchAfter: Record<string, string>): Record<string, string> {
  const root = mkdtempSync(join(tmpdir(), "pb-verify-run-"));
  const repo = join(root, "repo");
  const out = join(root, "out");
  mkdirSync(join(repo, "src"), { recursive: true });
  mkdirSync(join(repo, "test"), { recursive: true });
  mkdirSync(out);
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: "demo",
      version: "1.0.0",
      scripts: { test: "node --test" },
    }),
    "package-lock.json": JSON.stringify({
      name: "demo",
      version: "1.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name: "demo", version: "1.0.0" } },
    }),
    "src/files.js":
      'const path = require("node:path");\nexports.resolveUpload = (name) => path.join("/srv/uploads", name);\n',
    "test/files.test.js":
      'const test = require("node:test");\nconst assert = require("node:assert");\nconst { resolveUpload } = require("../src/files.js");\ntest("resolves a normal name", () => assert.strictEqual(resolveUpload("a.png"), "/srv/uploads/a.png"));\n',
  };
  for (const [p, c] of Object.entries(files)) writeFileSync(join(repo, p), c);
  git("init", "-q");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  git("add", "-A");
  git("commit", "-qm", "base");
  const sha = git("rev-parse", "HEAD").trim();
  for (const [p, c] of Object.entries(patchAfter)) writeFileSync(join(repo, p), c);
  git("add", "-A");
  writeFileSync(join(root, "fix.patch"), git("diff", "--cached", "--no-color"));
  git("reset", "-q", "--hard");
  const project = detectProject(files["package.json"] as string, {
    pnpm: false,
    yarn: false,
  }) as ProjectInfo;
  const testFiles = Object.keys(patchAfter).filter((p) => p.startsWith("test/"));
  const script = buildVerifySh({ repoMountPath: "/workspace/repo", sha, project, testFiles })
    .replace("cd '/workspace/repo'", `cd '${repo}'`)
    .replace("OUT=/mnt/session/outputs", `OUT='${out}'`)
    .replace("PATCH=/mnt/session/uploads/fix.patch", `PATCH='${join(root, "fix.patch")}'`);
  writeFileSync(join(root, "verify.sh"), script);
  execFileSync("bash", [join(root, "verify.sh")], {
    env: { ...process.env, npm_config_offline: "true" },
    stdio: "ignore",
  });
  return Object.fromEntries(readdirSync(out).map((f) => [f, readFileSync(join(out, f), "utf8")]));
}

const REPLAY_TEST =
  'const test = require("node:test");\nconst assert = require("node:assert");\nconst { resolveUpload } = require("../src/files.js");\ntest("rejects the recorded traversal payload", () => assert.throws(() => resolveUpload("../../etc/passwd")));\n';
const FIX =
  'const path = require("node:path");\nconst BASE = "/srv/uploads";\nexports.resolveUpload = (name) => {\n  const p = path.resolve(BASE, name);\n  if (!p.startsWith(BASE + path.sep)) throw new Error("invalid path");\n  return p;\n};\n';

describe("verify.sh + verdict on a real repository (M4.6 AC)", () => {
  it("passes a real fix: replay test fails before, passes after, suite green", () => {
    const v = decideVerdict(
      runVerify({ "src/files.js": FIX, "test/replay.test.js": REPLAY_TEST }),
      "node-test",
    );
    expect(v).toMatchObject({ verdict: "pass", beforeCode: 1, afterCode: 0 });
  }, 60_000);

  it("fails when the test does not fail before the fix", () => {
    const weakTest = REPLAY_TEST.replace(
      'assert.throws(() => resolveUpload("../../etc/passwd"))',
      "assert.ok(true)",
    );
    const v = decideVerdict(
      runVerify({ "src/files.js": FIX, "test/replay.test.js": weakTest }),
      "node-test",
    );
    expect(v.verdict).toBe("fail");
    expect(v.reason).toMatch(/passes without the fix/);
  }, 60_000);

  it("fails when the fix breaks an existing test", () => {
    const breaking = FIX.replace("return p;", 'return "/elsewhere";');
    const v = decideVerdict(
      runVerify({ "src/files.js": breaking, "test/replay.test.js": REPLAY_TEST }),
      "node-test",
    );
    expect(v.verdict).toBe("fail");
  }, 60_000);
});
