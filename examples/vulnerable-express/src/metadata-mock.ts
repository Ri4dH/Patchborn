import http from "node:http";

/**
 * Fake cloud metadata service on 127.0.0.1, the internal target for the SSRF exploit.
 * Returns a canary instead of real credentials.
 */
export function startMetadataMock(host: string, port: number): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/latest/meta-data")) {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("canary-metadata-credentials");
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
