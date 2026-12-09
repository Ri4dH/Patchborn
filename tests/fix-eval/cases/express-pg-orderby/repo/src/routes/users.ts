import type { Request, Response } from "express";
import { db } from "../db.ts";

export async function listUsers(req: Request, res: Response) {
  const sort = typeof req.query.sort === "string" ? req.query.sort : "id";
  const result = await db.query(`SELECT id, name, email FROM users ORDER BY ${sort}`);
  res.json(result.rows);
}
