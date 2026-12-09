import assert from "node:assert/strict";
import { db } from "../src/db.js";
import { listOrders } from "../src/routes/orders.js";

describe("GET /orders", () => {
  it("returns the latest orders", async () => {
    let sql = "";
    db.query = async (text, params) => { sql = `${text} ${JSON.stringify(params ?? [])}`; return { rows: [{ id: 1, total: 10 }] }; };
    let body;
    await listOrders({ query: { limit: "5" } }, { json: (b) => { body = b; } });
    assert.deepEqual(body, [{ id: 1, total: 10 }]);
    assert.match(sql, /5/);
  });
});
