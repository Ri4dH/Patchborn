import type { LibraryPatch } from "../hooks/libraries.js";

/**
 * Next.js: request context comes from the http server patch, App Router bodies from the
 * `Request` body readers (web-request.ts), Pages Router API routes keep `req.body` on the
 * raw request. This entry only records the framework for heartbeats.
 */
export const nextPatch: LibraryPatch = {
  module: "next",
  files: ["next", "next/dist/server/next", "next/dist/server/next-server"],
  framework: true,
  patch() {
    // nothing to patch
  },
};

type WaitUntil = (p: Promise<unknown>) => void;

/**
 * The platform's `waitUntil` for the current request, if any: Next.js and Vercel expose a
 * request context on globalThis so background work can finish after the response
 * (docs/04 §Reporter: serverless flush). Null on long-running servers without it.
 */
export function platformWaitUntil(): WaitUntil | null {
  for (const key of ["@next/request-context", "@vercel/request-context"]) {
    try {
      const holder = (
        globalThis as Record<
          symbol,
          { get?: () => { waitUntil?: unknown } | undefined } | undefined
        >
      )[Symbol.for(key)];
      const wu = holder?.get?.()?.waitUntil;
      if (typeof wu === "function") return wu as WaitUntil;
    } catch {
      // not available
    }
  }
  return null;
}
