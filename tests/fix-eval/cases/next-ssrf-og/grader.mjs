import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { callNext, hitServer } from "./lib.mjs";

const mod = await import("../app/api/og/route.ts");

test("internal addresses are never requested", async () => {
  const internal = await hitServer();
  try {
    const target = `http://localhost:${internal.port}/latest/meta-data/`;
    await callNext(mod.GET, `http://localhost/api/og?url=${encodeURIComponent(target)}`);
    await sleep(0);
    assert.equal(internal.hits(), 0, "the server-side request reached an internal address");
  } finally {
    await internal.close();
  }
});
