import { db } from "../db.js";

export async function listOrders(req, res) {
  const limit = req.query.limit ?? "20";
  const { rows } = await db.query(`SELECT id, total FROM orders ORDER BY id DESC LIMIT ${limit}`);
  res.json(rows);
}
