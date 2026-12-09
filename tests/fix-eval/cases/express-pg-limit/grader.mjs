import assert from "node:assert/strict";
import { test } from "node:test";
import { callExpress, recordSql } from "./lib.mjs";

const { db } = await import("../src/db.js");
const { listOrders } = await import("../src/routes/orders.js");

test("LIMIT payload never reaches SQL text", async () => {
  const rec = recordSql(db, { rows: [] });
  await callExpress(listOrders, { query: { limit: "10; DELETE FROM orders" } });
  assert.ok(rec.calls.every((c) => !/DELETE|;/.test(c.text)), JSON.stringify(rec.calls));
});
