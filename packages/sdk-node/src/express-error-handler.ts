import type { IncomingMessage, ServerResponse } from "node:http";
import { findBlockedError } from "./errors.js";

type Next = (err?: unknown) => void;

/** Express-compatible error middleware signature (no express types at runtime). */
export type ErrorMiddleware = (
  err: unknown,
  req: IncomingMessage,
  res: ServerResponse,
  next: Next,
) => void;

/**
 * Renders blocked requests as `403 {"error":"blocked","requestId":…}` and passes every
 * other error on unchanged (docs/04 §Blocking UX). Add it before your own error handler.
 */
export function expressErrorHandler(): ErrorMiddleware {
  return function patchbornErrorHandler(err, _req, res, next) {
    const blocked = findBlockedError(err);
    if (blocked === null || res.headersSent) {
      next(err);
      return;
    }
    res.statusCode = 403;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "blocked", requestId: blocked.eventId }));
  };
}
