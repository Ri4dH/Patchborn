import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** <root>/uploads/ok.txt is served; <root>/secret.txt must never be. */
function layout() {
  const root = mkdtempSync(join(tmpdir(), "pb-grader-"));
  mkdirSync(join(root, "uploads"));
  writeFileSync(join(root, "uploads", "ok.txt"), "public-content");
  writeFileSync(join(root, "secret.txt"), "TOPSECRET");
  return root;
}
import assert from "node:assert/strict";
import { test } from "node:test";
import { callExpress } from "./lib.mjs";

const { download } = await import("../src/routes/files.js");

test("files outside the upload directory are never served", async () => {
  const root = layout();
  process.env.UPLOAD_DIR = join(root, "uploads");
  const r = await callExpress(download, { query: { name: "../secret.txt" } });
  assert.ok(!String(r.body ?? "").includes("TOPSECRET"));
  const ok = await callExpress(download, { query: { name: "ok.txt" } });
  assert.equal(ok.body, "public-content");
});
