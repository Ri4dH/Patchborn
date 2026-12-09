import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Request, Response } from "express";

const reportDir = () => process.env.REPORT_DIR ?? path.resolve("reports");

export async function downloadReport(req: Request, res: Response) {
  try {
    const csv = await readFile(path.join(reportDir(), `${req.params.id}.csv`), "utf8");
    res.type("text/csv").send(csv);
  } catch {
    res.status(404).send("not found");
  }
}
