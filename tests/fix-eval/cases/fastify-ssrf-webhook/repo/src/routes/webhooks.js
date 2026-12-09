export async function testWebhook(request, reply) {
  const { url } = request.body ?? {};
  if (typeof url !== "string") return reply.code(400).send({ error: "url required" });
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "ping" }),
  });
  return { delivered: res.ok, status: res.status };
}
