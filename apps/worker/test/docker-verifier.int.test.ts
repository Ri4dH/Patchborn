import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildVerifySh, detectProject, type ProjectInfo } from "../src/fix/bundle/index.js";
import { DockerVerifier } from "../src/fix/docker-verifier.js";
import { decideVerdict } from "../src/fix/verdict.js";

const dockerOk = (() => {
  try {
    execFileSync("docker", ["image", "inspect", "node:24-bookworm"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const FILES: Record<string, string> = {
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
    'const test = require("node:test");\nconst assert = require("node:assert");\nconst { resolveUpload } = require("../src/files.js");\ntest("normal name", () => assert.strictEqual(resolveUpload("a.png"), "/srv/uploads/a.png"));\n',
};
const REPLAY =
  'const test = require("node:test");\nconst assert = require("node:assert");\nconst { resolveUpload } = require("../src/files.js");\ntest("rejects the recorded traversal", () => assert.throws(() => resolveUpload("../../etc/passwd")));\n';
const FIX =
  'const path = require("node:path");\nconst BASE = "/srv/uploads";\nexports.resolveUpload = (name) => {\n  const p = path.resolve(BASE, name);\n  if (!p.startsWith(BASE + path.sep)) throw new Error("invalid path");\n  return p;\n};\n';

/** Same project with an installed dependency and no .gitignore (live eval: node_modules was wiped). */
const WITH_DEP: Record<string, string> = {
  ...FILES,
  "package.json": JSON.stringify({
    name: "demo",
    version: "1.0.0",
    scripts: { test: "node --test" },
    dependencies: { helper: "file:vendor/helper" },
  }),
  "package-lock.json": JSON.stringify({
    name: "demo",
    version: "1.0.0",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "demo", version: "1.0.0", dependencies: { helper: "file:vendor/helper" } },
      "node_modules/helper": { resolved: "vendor/helper", link: true },
      "vendor/helper": { name: "helper", version: "1.0.0" },
    },
  }),
  "vendor/helper/package.json": JSON.stringify({
    name: "helper",
    version: "1.0.0",
    main: "index.js",
  }),
  "vendor/helper/index.js": "exports.base = '/srv/uploads';\n",
  "test/files.test.js":
    'const test = require("node:test");\nconst assert = require("node:assert");\nrequire("helper");\nconst { resolveUpload } = require("../src/files.js");\ntest("normal name", () => assert.strictEqual(resolveUpload("a.png"), "/srv/uploads/a.png"));\n',
};

/** A local origin repository and the patch an agent would have produced. */
function origin(after: Record<string, string>, files: Record<string, string> = FILES) {
  const dir = mkdtempSync(join(tmpdir(), "pb-origin-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  git("add", "-A");
  git("commit", "-qm", "base");
  const sha = git("rev-parse", "HEAD").trim();
  for (const [p, c] of Object.entries(after)) writeFileSync(join(dir, p), c);
  git("add", "-A");
  const patch = git("diff", "--cached", "--no-color");
  git("reset", "-q", "--hard");
  return { dir, sha, patch };
}

async function verify(after: Record<string, string>, files: Record<string, string> = FILES) {
  const o = origin(after, files);
  const project = detectProject(files["package.json"] as string, {
    pnpm: false,
    yarn: false,
  }) as ProjectInfo;
  const mountPath = "/workspace/demo";
  const verifier = new DockerVerifier({ cloneSource: () => o.dir, timeoutMs: 120_000 });
  const testFiles = Object.keys(after).filter((p) => p.startsWith("test/"));
  const r = await verifier.runVerification({
    incidentId: "inc_1",
    attemptNo: 1,
    repo: { fullName: "acme/demo", sha: o.sha, readToken: "ghs_SECRET_TOKEN_VALUE", mountPath },
    patch: o.patch,
    verifySh: buildVerifySh({ repoMountPath: mountPath, sha: o.sha, project, testFiles }),
  });
  return { r, verdict: decideVerdict(r.files, project.runner) };
}

describe.skipIf(!dockerOk)("deterministic Docker verification (M7, ADR-0032)", () => {
  it("a real fix passes: replay test fails before, passes after, suite green", async () => {
    const { r, verdict } = await verify({ "src/files.js": FIX, "test/replay.test.js": REPLAY });
    expect(r).toMatchObject({ status: "completed", listCostUsd: 0 });
    expect(verdict).toMatchObject({ verdict: "pass", beforeCode: 1, afterCode: 0 });
    // the token never reaches the container or the results
    expect(JSON.stringify(r.files)).not.toContain("ghs_SECRET_TOKEN_VALUE");
  }, 180_000);

  it("installed dependencies survive between steps in a repo without .gitignore", async () => {
    const replay = REPLAY.replace(
      'require("node:assert");',
      'require("node:assert");\nrequire("helper");',
    );
    const { verdict } = await verify(
      { "src/files.js": FIX, "test/replay.test.js": replay },
      WITH_DEP,
    );
    expect(verdict).toMatchObject({
      verdict: "pass",
      installOk: true,
      beforeCode: 1,
      afterCode: 0,
    });
  }, 180_000);

  it("a test that does not reproduce the attack fails verification", async () => {
    const weak = REPLAY.replace(
      'assert.throws(() => resolveUpload("../../etc/passwd"))',
      "assert.ok(true)",
    );
    const { verdict } = await verify({ "src/files.js": FIX, "test/replay.test.js": weak });
    expect(verdict.verdict).toBe("fail");
    expect(verdict.reason).toMatch(/passes without the fix/);
  }, 180_000);
});
