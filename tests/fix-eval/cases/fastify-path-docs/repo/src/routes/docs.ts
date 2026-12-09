import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";

const docsDir = () => process.env.DOCS_DIR ?? path.resolve("docs");

export async function showDoc(request: FastifyRequest<{ Params: { page: string } }>, reply: FastifyReply) {
  try {
    return await readFile(path.join(docsDir(), `${request.params.page}.md`), "utf8");
  } catch {
    return reply.code(404).send("no such page");
  }
}
