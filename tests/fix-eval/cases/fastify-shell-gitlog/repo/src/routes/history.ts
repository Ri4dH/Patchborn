import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { FastifyRequest } from "fastify";

const sh = promisify(exec);

export function parseLog(stdout: string) {
  return stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => ({ sha: line.slice(0, line.indexOf(" ")), subject: line.slice(line.indexOf(" ") + 1) }));
}

export async function fileHistory(request: FastifyRequest<{ Querystring: { file?: string } }>) {
  const file = request.query.file ?? "README.md";
  const { stdout } = await sh(`git log --oneline -n 5 -- ${file}`);
  return { commits: parseLog(stdout) };
}
