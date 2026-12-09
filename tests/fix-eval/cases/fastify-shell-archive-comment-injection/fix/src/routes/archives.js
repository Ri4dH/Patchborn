const { execFile } = require("child_process");

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

async function archive(request, reply) {
  const name = String(request.body?.name ?? "");
  if (!name) return reply.code(400).send({ error: "name required" });
  if (!SAFE_NAME.test(name)) return reply.code(400).send({ error: "invalid name" });
  await new Promise((resolve) => execFile("tar", ["-czf", `archives/${name}.tgz`, `uploads/${name}`], () => resolve()));
  return { archived: name };
}

module.exports = { archive };
