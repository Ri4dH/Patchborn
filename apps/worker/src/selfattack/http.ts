import * as http from "node:http";
import * as https from "node:https";
import type { LookupFunction } from "node:net";
import type { ResolvedTarget } from "./target.js";

/**
 * One probe request to the pinned target address (the hostname is kept for Host and TLS
 * SNI). Never follows redirects; 5 s timeout; the body is drained and discarded.
 */
export function probeRequest(
  t: ResolvedTarget,
  e: { method: string; path: string; body?: Record<string, string> },
  headers: Record<string, string>,
  timeoutMs = 5000,
): Promise<{ status: number }> {
  const lookup: LookupFunction = (_host, opts, cb) => {
    if ((opts as { all?: boolean })?.all)
      (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
        { address: t.address, family: t.family },
      ]);
    else cb(null, t.address, t.family);
  };
  const url = new URL(e.path, t.base);
  const payload = e.body ? JSON.stringify(e.body) : undefined;
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const req = mod.request(
      url,
      {
        method: e.method,
        lookup,
        agent: false,
        timeout: timeoutMs,
        headers: {
          ...headers,
          ...(payload
            ? {
                "content-type": "application/json",
                "content-length": String(Buffer.byteLength(payload)),
              }
            : {}),
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
        res.on("error", () => resolve({ status: 0 }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve({ status: 0 }));
    req.end(payload);
  });
}
