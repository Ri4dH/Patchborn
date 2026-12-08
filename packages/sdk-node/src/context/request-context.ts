import type { IncomingMessage, ServerResponse } from "node:http";

/** Per-request state kept in AsyncLocalStorage (docs/04 §Request context). */
export interface RequestContext {
  /** Reference to the request object; never copied. */
  readonly req: IncomingMessage;
  readonly res: ServerResponse | null;
  readonly startedAt: number;
  blocked: boolean;
  userIdHash: string | null;
  probeNonce: string | null;
}

/** Creates a context for an incoming request. */
export function createRequestContext(
  req: IncomingMessage,
  res: ServerResponse | null,
): RequestContext {
  return { req, res, startedAt: Date.now(), blocked: false, userIdHash: null, probeNonce: null };
}
