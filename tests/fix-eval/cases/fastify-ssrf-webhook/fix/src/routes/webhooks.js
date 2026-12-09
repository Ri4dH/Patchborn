import { assertPublicHttpUrl } from "../lib/safe-url.js";

export async function testWebhook(request, reply) {
  const { url } = request.body ?? {};
  if (typeof url !== "string") return reply.code(400).send({ error: "url required" });
  let target;
  try {
    target = await assertPublicHttpUrl(url);
  } catch {
    return reply.code(400).send({ error: "url not allowed" });
  }
  const res = await fetch(target, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "ping" }),
  });
  return { delivered: res.ok, status: res.status };
}
