const { db } = require("../db");

async function searchProducts(req, res) {
  const q = String(req.query.q ?? "");
  const [rows] = await db.query("SELECT id, name, price FROM products WHERE name LIKE ?", [`%${q}%`]);
  res.json(rows);
}

module.exports = { searchProducts };
