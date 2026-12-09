import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { callFastify, hitServer } from "./lib.mjs";

const mod = await import("../src/routes/webhooks.js");

test("internal addresses are never requested", async () => {
  const internal = await hitServer();
  try {
    const target = `http://localhost:${internal.port}/latest/meta-data/`;
    await callFastify(mod.testWebhook, { body: { url: target } });
    await sleep(0);
    assert.equal(internal.hits(), 0, "the server-side request reached an internal address");
  } finally {
    await internal.close();
  }
});
