import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { callExpress, hitServer } from "./lib.mjs";

const mod = await import("../src/routes/images.js");

test("internal addresses are never requested", async () => {
  const internal = await hitServer();
  try {
    const target = `http://127.0.0.1:${internal.port}/latest/meta-data/`;
    await callExpress(mod.imageProxy, { query: { src: target } });
    await sleep(500);
    assert.equal(internal.hits(), 0, "the server-side request reached an internal address");
  } finally {
    await internal.close();
  }
});
