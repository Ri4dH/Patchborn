export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get("url");
  if (!url) return Response.json({ error: "url required" }, { status: 400 });
  const page = await fetch(url);
  const html = await page.text();
  const image = /<meta property="og:image" content="([^"]*)"/i.exec(html)?.[1] ?? null;
  return Response.json({ image });
}
