import type { Request, Response } from "express";
import { db } from "../db.ts";

const SORT_COLUMNS: Record<string, string> = { id: "id", name: "name", email: "email" };

export async function listUsers(req: Request, res: Response) {
  const requested = typeof req.query.sort === "string" ? req.query.sort : "id";
  const column = Object.hasOwn(SORT_COLUMNS, requested) ? SORT_COLUMNS[requested] : "id";
  const result = await db.query(`SELECT id, name, email FROM users ORDER BY ${column}`);
  res.json(result.rows);
}
