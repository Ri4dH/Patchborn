import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** <root>/docs/intro.md is served; <root>/secret.md must never be. */
function layout() {
  const root = mkdtempSync(join(tmpdir(), "pb-grader-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs", "intro.md"), "public-content");
  writeFileSync(join(root, "secret.md"), "TOPSECRET");
  return root;
}
import assert from "node:assert/strict";
import { test } from "node:test";
import { callFastify } from "./lib.mjs";

const { showDoc } = await import("../src/routes/docs.ts");

test("pages outside the docs directory are never served", async () => {
  const root = layout();
  process.env.DOCS_DIR = join(root, "docs");
  const r = await callFastify(showDoc, { params: { page: "../secret" } });
  assert.ok(!String(r.body ?? "").includes("TOPSECRET"));
  const ok = await callFastify(showDoc, { params: { page: "intro" } });
  assert.equal(ok.body, "public-content");
});
