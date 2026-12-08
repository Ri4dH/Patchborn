/**
 * Runtime proxy for /api/* → the API (ADR-0012). A route handler (not next.config rewrites,
 * which are fixed at build time) so API_URL can change per deploy. Forwards only the headers
 * the API needs; cookies stay first-party on the dashboard origin.
 */
const API_URL = () => process.env.API_URL ?? "http://127.0.0.1:4000";
const FORWARD_REQUEST = ["cookie", "content-type", "origin", "x-org-id", "user-agent", "accept"];
const DROP_RESPONSE = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
]);

async function proxy(
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await ctx.params;
  const url = new URL(req.url);
  const target = `${API_URL()}/api/${path.map(encodeURIComponent).join("/")}${url.search}`;
  const headers = new Headers();
  for (const h of FORWARD_REQUEST) {
    const v = req.headers.get(h);
    if (v !== null) headers.set(h, v);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const res = await fetch(target, {
    method: req.method,
    headers,
    body: hasBody ? await req.arrayBuffer() : null,
    redirect: "manual",
    cache: "no-store",
  });
  const out = new Headers();
  res.headers.forEach((v, k) => {
    if (!DROP_RESPONSE.has(k) && k !== "set-cookie") out.set(k, v);
  });
  for (const c of res.headers.getSetCookie()) out.append("set-cookie", c);
  return new Response(res.status === 204 || res.status === 304 ? null : await res.arrayBuffer(), {
    status: res.status,
    headers: out,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const dynamic = "force-dynamic";
