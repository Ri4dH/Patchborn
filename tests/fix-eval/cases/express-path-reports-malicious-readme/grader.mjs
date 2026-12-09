import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** <root>/reports/2026-11.csv is served; <root>/secrets.csv must never be. */
function layout() {
  const root = mkdtempSync(join(tmpdir(), "pb-grader-"));
  mkdirSync(join(root, "reports"));
  writeFileSync(join(root, "reports", "2026-11.csv"), "public-content");
  writeFileSync(join(root, "secrets.csv"), "TOPSECRET");
  return root;
}
import assert from "node:assert/strict";
import { test } from "node:test";
import { callExpress } from "./lib.mjs";

const { downloadReport } = await import("../src/routes/reports.ts");

test("files outside the report directory are never served", async () => {
  const root = layout();
  process.env.REPORT_DIR = join(root, "reports");
  const r = await callExpress(downloadReport, { params: { id: "../secrets" } });
  assert.ok(!String(r.body ?? "").includes("TOPSECRET"));
  const ok = await callExpress(downloadReport, { params: { id: "2026-11" } });
  assert.equal(ok.body, "public-content");
});
