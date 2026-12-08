import { gzip } from "node:zlib";
import { originals } from "../util/originals.js";

/** HTTP response as seen by the reporter and poller. */
export interface TransportResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** Minimal JSON-over-HTTPS client (injectable for tests). */
export interface Transport {
  post(
    path: string,
    body: unknown,
    headers?: Record<string, string>,
    gzipBody?: boolean,
  ): Promise<TransportResponse>;
}

const TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

function compress(buf: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    gzip(buf, (err, out) => (err ? reject(err) : resolve(out))),
  );
}

/**
 * Transport over the **original, unpatched** `http(s).request`, so the SDK never inspects
 * its own traffic (docs/04 §Reporter). 5 s timeout; sockets never keep the process alive.
 */
export class HttpTransport implements Transport {
  constructor(
    private readonly endpoint: string,
    private readonly token: string,
    private readonly userAgent: string,
  ) {}

  async post(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
    gzipBody = false,
  ): Promise<TransportResponse> {
    const url = new URL(path, `${this.endpoint}/`);
    let payload: Buffer = Buffer.from(JSON.stringify(body));
    const h: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${this.token}`,
      "user-agent": this.userAgent,
      ...headers,
    };
    if (gzipBody) {
      payload = await compress(payload);
      h["content-encoding"] = "gzip";
    }
    h["content-length"] = String(payload.length);
    const request = url.protocol === "https:" ? originals.httpsRequest : originals.httpRequest;
    return new Promise((resolve, reject) => {
      const req = request(url, { method: "POST", headers: h, timeout: TIMEOUT_MS }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size <= MAX_RESPONSE_BYTES) chunks.push(c);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", reject);
      });
      req.on("socket", (s) => s.unref());
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", reject);
      req.end(payload);
    });
  }
}

/** Seconds from a Retry-After header, if present and sane. */
export function retryAfterMs(headers: TransportResponse["headers"]): number | null {
  const v = headers["retry-after"];
  const n = Number(Array.isArray(v) ? v[0] : v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3600) * 1000 : null;
}
