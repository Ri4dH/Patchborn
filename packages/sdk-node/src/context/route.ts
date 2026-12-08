import type { IncomingMessage } from "node:http";
import { redact, truncate } from "@patchborn/shared";

/** Route information for a detection (docs/10 DetectionEvent.route). */
export interface RouteInfo {
  method: string;
  /** Framework route template, e.g. `/api/users/:id`; null when unknown. */
  template: string | null;
  /** Redacted request path without query string, ≤ 200 chars. */
  path: string;
}

const MAX_PATH = 200;

interface ExpressLikeRequest extends IncomingMessage {
  route?: { path?: unknown };
  baseUrl?: unknown;
  originalUrl?: unknown;
  /** Set by our framework adapters (Fastify, Next) when they know the template. */
  __patchbornRoute?: unknown;
}

/** Reads the route template lazily from framework fields on `req`. */
export function routeTemplate(req: IncomingMessage): string | null {
  const r = req as ExpressLikeRequest;
  if (typeof r.__patchbornRoute === "string") return r.__patchbornRoute;
  const path = r.route?.path;
  if (typeof path !== "string") return null;
  const base = typeof r.baseUrl === "string" ? r.baseUrl : "";
  const joined = `${base}${path}`;
  return joined === "" ? "/" : joined;
}

/** The full request URL; Express rewrites `req.url` inside mounted routers. */
export function requestUrl(req: IncomingMessage): string {
  const original = (req as ExpressLikeRequest).originalUrl;
  if (typeof original === "string") return original;
  return typeof req.url === "string" ? req.url : "/";
}

/** Route info for events: method, template and redacted path. */
export function routeInfo(req: IncomingMessage): RouteInfo {
  const url = requestUrl(req);
  const q = url.indexOf("?");
  const path = q === -1 ? url : url.slice(0, q);
  return {
    method: (req.method ?? "GET").toUpperCase(),
    template: routeTemplate(req),
    path: truncate(redact(path.slice(0, 4096)), MAX_PATH),
  };
}
