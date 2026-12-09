const { db } = require("../db");

async function listInvoices(req, res) {
  const status = String(req.query.status ?? "open");
  const { rows } = await db.query("SELECT id, amount FROM invoices WHERE status = $1", [status]);
  res.json(rows);
}

module.exports = { listInvoices };
