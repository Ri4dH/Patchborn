import { gunzip } from "node:zlib";
import type { FastifyInstance, FastifyRequest } from "fastify";

/** Max decompressed JSON body (compressed bodies are capped by Fastify's bodyLimit). */
export const MAX_DECOMPRESSED_BYTES = 5 * 1024 * 1024;

function decompress(buf: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    gunzip(buf, { maxOutputLength: MAX_DECOMPRESSED_BYTES }, (err, out) =>
      err ? reject(err) : resolve(out),
    );
  });
}

/** JSON parser that accepts `Content-Encoding: gzip` bodies (SDK event batches). */
export function registerGzipJson(app: FastifyInstance): void {
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    async (req: FastifyRequest, body: Buffer) => {
      let raw = body;
      if (req.headers["content-encoding"] === "gzip") {
        try {
          raw = await decompress(body);
        } catch (err) {
          const tooLarge = (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
          throw Object.assign(new Error(tooLarge ? "payload too large" : "invalid gzip body"), {
            statusCode: tooLarge ? 413 : 400,
          });
        }
      }
      if (raw.length === 0) return {};
      try {
        return JSON.parse(raw.toString("utf8")) as unknown;
      } catch {
        throw Object.assign(new Error("invalid JSON body"), { statusCode: 400 });
      }
    },
  );
}
