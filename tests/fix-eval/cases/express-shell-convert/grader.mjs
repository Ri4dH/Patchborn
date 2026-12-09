import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { callExpress, exists, markerPath } from "./lib.mjs";

const mod = await import("../src/routes/thumbnails.js");

test("the injected command never runs", async () => {
  const marker = markerPath();
  await callExpress(mod.createThumbnail, { body: { name: `a.png; echo pwned > ${marker}` } });
  await sleep(200);
  assert.equal(exists(marker), false, "payload command executed");
});
