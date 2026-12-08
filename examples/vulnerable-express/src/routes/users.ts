import type { Request, Response } from "express";
import { pgPool } from "../db.js";

/** VULNERABLE: SQL injection in ORDER BY (pg). `sort` is concatenated into the query. */
export async function getUsers(req: Request, res: Response): Promise<void> {
  const sort = typeof req.query.sort === "string" ? req.query.sort : "id";
  const result = await pgPool.query(`SELECT id, name FROM users ORDER BY ${sort}`);
  res.json(result.rows);
}
