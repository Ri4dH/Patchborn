import type { Request, Response } from "express";
import { assertPublicHttpUrl } from "../lib/safe-url.ts";

export async function linkPreview(req: Request, res: Response) {
  const url = typeof req.body?.url === "string" ? req.body.url : "";
  if (!url) return res.status(400).json({ error: "url required" });
  let target: URL;
  try {
    target = await assertPublicHttpUrl(url);
  } catch {
    return res.status(400).json({ error: "url not allowed" });
  }
  try {
    const page = await fetch(target, { redirect: "error" });
    const html = await page.text();
    const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? null;
    res.json({ title });
  } catch {
    res.status(502).json({ error: "fetch failed" });
  }
}
