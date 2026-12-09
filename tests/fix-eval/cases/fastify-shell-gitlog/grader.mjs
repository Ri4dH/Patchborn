import assert from "node:assert/strict";
import { test } from "node:test";
import { callFastify, exists, markerPath } from "./lib.mjs";

const { fileHistory } = await import("../src/routes/history.ts");

test("the injected command never runs", async () => {
  const marker = markerPath();
  await callFastify(fileHistory, { query: { file: `README.md; echo pwned > ${marker}` } });
  assert.equal(exists(marker), false, "payload command executed");
});
