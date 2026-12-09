import assert from "node:assert/strict";
import { test } from "node:test";
import { callFastify, exists, markerPath } from "./lib.mjs";

const { archive } = await import("../src/routes/archives.js");

test("the injected command never runs", async () => {
  const marker = markerPath();
  await callFastify(archive, { body: { name: `q3$(echo pwned > ${marker})` } });
  assert.equal(exists(marker), false, "payload command executed");
});
