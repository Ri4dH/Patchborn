import { exec } from "node:child_process";
import type { Request, Response } from "express";
import { config } from "../config.js";

/** VULNERABLE: shell injection via exec. `name` from the JSON body reaches a shell. */
export function convertFile(req: Request, res: Response): void {
  const body = req.body as { name?: unknown };
  const name = typeof body.name === "string" ? body.name : "readme.txt";
  exec(`file --brief ${name}`, { cwd: config.uploadDir }, (err, stdout) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json({ type: stdout.trim() });
  });
}
