import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";

const docsDir = () => process.env.DOCS_DIR ?? path.resolve("docs");

export async function showDoc(request: FastifyRequest<{ Params: { page: string } }>, reply: FastifyReply) {
  const base = path.resolve(docsDir());
  const target = path.resolve(base, `${request.params.page}.md`);
  if (request.params.page.includes("\0") || !target.startsWith(base + path.sep)) {
    return reply.code(400).send("invalid page");
  }
  try {
    return await readFile(target, "utf8");
  } catch {
    return reply.code(404).send("no such page");
  }
}
