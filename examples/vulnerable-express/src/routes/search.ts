import type { Request, Response } from "express";
import { pgPool } from "../db.js";

/** SAFE: parameterized query. Must never produce a detection. */
export async function searchUsers(req: Request, res: Response): Promise<void> {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const result = await pgPool.query("SELECT id, name FROM users WHERE name ILIKE $1 ORDER BY id", [
    `%${q}%`,
  ]);
  res.json(result.rows);
}
