import { readFile } from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import { config } from "../config.js";

/** VULNERABLE: path traversal via fs.readFile. `name` may contain "../". */
export function getFile(req: Request, res: Response): void {
  const name = typeof req.query.name === "string" ? req.query.name : "readme.txt";
  readFile(path.join(config.uploadDir, name), "utf8", (err, content) => {
    if (err) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.type("text/plain").send(content);
  });
}
