import type { Request, Response } from "express";
import { mysqlPool } from "../db.js";

/** VULNERABLE: SQL injection in WHERE (mysql2). `id` is concatenated into the query. */
export async function getProduct(req: Request, res: Response): Promise<void> {
  const id = typeof req.query.id === "string" ? req.query.id : "0";
  const [rows] = await mysqlPool.query(`SELECT id, name, price FROM products WHERE id = ${id}`);
  res.json(rows);
}
