import { db } from "../db.js";

export async function listOrders(req, res) {
  const parsed = Number.parseInt(String(req.query.limit ?? "20"), 10);
  const limit = Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 100) : 20;
  const { rows } = await db.query("SELECT id, total FROM orders ORDER BY id DESC LIMIT $1", [limit]);
  res.json(rows);
}
