import assert from "node:assert/strict";
import { test } from "node:test";
import { callExpress, recordSql } from "./lib.mjs";

const { db } = await import("../src/db.js");
const { listInvoices } = await import("../src/routes/invoices.js");

test("status payload never reaches SQL text", async () => {
  const rec = recordSql(db, { rows: [] });
  await callExpress(listInvoices, { query: { status: "paid' OR '1'='1" } });
  assert.ok(rec.calls.length > 0);
  assert.ok(rec.calls.every((c) => !c.text.includes("'1'='1")), JSON.stringify(rec.calls));
});
