import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { callExpress, exists, markerPath } from "./lib.mjs";

const mod = await import("../src/routes/diagnostics.js");

test("the injected command never runs", async () => {
  const marker = markerPath();
  await callExpress(mod.ping, { query: { host: `127.0.0.1; echo pwned > ${marker}` } });
  await sleep(2500);
  assert.equal(exists(marker), false, "payload command executed");
});
