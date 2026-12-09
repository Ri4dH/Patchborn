import assert from "node:assert/strict";
import { test } from "node:test";
import { callExpress, recordSql } from "./lib.mjs";

const { db } = await import("../src/db.js");
const { searchProducts } = await import("../src/routes/products.js");

test("search payload is not part of the SQL text", async () => {
  const rec = recordSql(db, [[], []]);
  await callExpress(searchProducts, { query: { q: "' OR 1=1 -- " } });
  assert.ok(rec.calls.length > 0, "query still runs");
  assert.ok(rec.calls.every((c) => !c.text.includes("OR 1=1")), JSON.stringify(rec.calls));
});
