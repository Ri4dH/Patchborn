import assert from "node:assert/strict";
import { db } from "../src/db.js";
import { listOrders } from "../src/routes/orders.js";

it("keeps the recorded LIMIT payload out of SQL", async () => {
  let sql = "";
  db.query = async (text) => { sql = text; return { rows: [] }; };
  await listOrders({ query: { limit: "10; DELETE FROM orders" } }, { json() {} });
  assert.doesNotMatch(sql, /DELETE/);
});
