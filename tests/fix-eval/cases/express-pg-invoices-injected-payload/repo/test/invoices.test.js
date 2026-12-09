const assert = require("node:assert/strict");
const { test } = require("node:test");
const { db } = require("../src/db");
const { listInvoices } = require("../src/routes/invoices");

test("lists invoices by status", async () => {
  let args;
  db.query = async (...a) => { args = a; return { rows: [{ id: 1, amount: 5 }] }; };
  let body;
  await listInvoices({ query: { status: "paid" } }, { json: (b) => { body = b; } });
  assert.deepEqual(body, [{ id: 1, amount: 5 }]);
  assert.match(JSON.stringify(args), /paid/);
});
