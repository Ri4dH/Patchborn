import { assertPublicHttpUrl } from "../../../lib/safe-url.ts";

export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get("url");
  if (!url) return Response.json({ error: "url required" }, { status: 400 });
  let target: URL;
  try {
    target = await assertPublicHttpUrl(url);
  } catch {
    return Response.json({ error: "url not allowed" }, { status: 400 });
  }
  const page = await fetch(target, { redirect: "error" });
  const html = await page.text();
  const image = /<meta property="og:image" content="([^"]*)"/i.exec(html)?.[1] ?? null;
  return Response.json({ image });
}
