import { readFile } from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";

/** VULNERABLE: path traversal via fs.readFile. `name` may contain "../". */
export function getFile(req: Request, res: Response, next: NextFunction): void {
  const name = typeof req.query.name === "string" ? req.query.name : "readme.txt";
  readFile(path.join(config.uploadDir, name), "utf8", (err, content) => {
    if (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
        res.status(404).json({ error: "not found" });
      else next(err);
      return;
    }
    res.type("text/plain").send(content);
  });
}
