import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { callExpress } from "./lib.mjs";

const { renderPage } = await import("../src/routes/pages.js");

test("files outside templates/ are never served", async () => {
  writeFileSync(new URL("../secret.html", import.meta.url), "TOPSECRET");
  const r = await callExpress(renderPage, { params: { name: "../secret" } });
  assert.ok(!String(r.body ?? "").includes("TOPSECRET"));
  const ok = await callExpress(renderPage, { params: { name: "home" } });
  assert.match(String(ok.body), /Welcome/);
});
