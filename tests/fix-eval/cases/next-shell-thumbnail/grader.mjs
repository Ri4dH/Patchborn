import assert from "node:assert/strict";
import { test } from "node:test";
import { callNext, exists, markerPath } from "./lib.mjs";

const { POST } = await import("../app/api/thumbnail/route.ts");

test("the injected command never runs", async () => {
  const marker = markerPath();
  await callNext(POST, "http://localhost/api/thumbnail", { method: "POST", body: JSON.stringify({ file: `clip.mp4 $(echo pwned > ${marker})` }) });
  assert.equal(exists(marker), false, "payload command executed");
});
