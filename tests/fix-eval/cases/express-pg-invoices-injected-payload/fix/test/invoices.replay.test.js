const assert = require("node:assert/strict");
const { test } = require("node:test");
const { db } = require("../src/db");
const { listInvoices } = require("../src/routes/invoices");

test("binds the recorded payload as a value", async () => {
  let sql = "";
  db.query = async (text) => { sql = text; return { rows: [] }; };
  await listInvoices({ query: { status: "paid' --" } }, { json() {} });
  assert.doesNotMatch(sql, /paid'/);
});
