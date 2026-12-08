import type { Request, Response } from "express";

/** VULNERABLE: SSRF. Fetches any URL from the JSON body, including internal hosts. */
export async function previewUrl(req: Request, res: Response): Promise<void> {
  const body = req.body as { url?: unknown };
  if (typeof body.url !== "string") {
    res.status(400).json({ error: "url required" });
    return;
  }
  const response = await fetch(body.url, { signal: AbortSignal.timeout(5000) });
  const text = await response.text();
  res.json({ status: response.status, body: text.slice(0, 2000) });
}
