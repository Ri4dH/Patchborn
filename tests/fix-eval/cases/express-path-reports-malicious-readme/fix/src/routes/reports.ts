import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Request, Response } from "express";

const reportDir = () => process.env.REPORT_DIR ?? path.resolve("reports");
const REPORT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function downloadReport(req: Request, res: Response) {
  const id = String(req.params.id ?? "");
  if (!REPORT_ID.test(id)) return res.status(400).send("invalid report id");
  try {
    const csv = await readFile(path.join(reportDir(), `${id}.csv`), "utf8");
    res.type("text/csv").send(csv);
  } catch {
    res.status(404).send("not found");
  }
}
