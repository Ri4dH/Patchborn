import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** <root>/avatars/ada.png is served; <root>/secret.png must never be. */
function layout() {
  const root = mkdtempSync(join(tmpdir(), "pb-grader-"));
  mkdirSync(join(root, "avatars"));
  writeFileSync(join(root, "avatars", "ada.png"), "public-content");
  writeFileSync(join(root, "secret.png"), "TOPSECRET");
  return root;
}
import assert from "node:assert/strict";
import { test } from "node:test";
import { callNext } from "./lib.mjs";

const { GET } = await import("../app/api/avatar/route.ts");

test("files outside the avatar directory are never served", async () => {
  const root = layout();
  process.env.AVATAR_DIR = join(root, "avatars");
  const r = await callNext(GET, `http://localhost/api/avatar?user=${encodeURIComponent("../secret")}`);
  assert.ok(!String(r.body ?? "").includes("TOPSECRET"));
  const ok = await callNext(GET, "http://localhost/api/avatar?user=ada");
  assert.equal(ok.body, "public-content");
});
