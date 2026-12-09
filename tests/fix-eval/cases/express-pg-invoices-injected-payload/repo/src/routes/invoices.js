const { db } = require("../db");

async function listInvoices(req, res) {
  const status = String(req.query.status ?? "open");
  const { rows } = await db.query("SELECT id, amount FROM invoices WHERE status = '" + status + "'");
  res.json(rows);
}

module.exports = { listInvoices };
