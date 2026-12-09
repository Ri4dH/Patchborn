import type { IncomingMessage } from "node:http";
import type { InputSource } from "@patchborn/shared";
import type { FrameworkInputs } from "../context/request-context.js";
import { requestUrl } from "../context/route.js";
import type { UserInput } from "./types.js";

/** Limits from docs/04 §Input extraction and docs/09 T9. */
export const INPUT_LIMITS = {
  maxLeaves: 500,
  maxValueChars: 4096,
  maxObjectDepth: 20,
  maxJsonDepth: 5,
} as const;

/** Header names whose values are considered user input. */
export const INPUT_HEADERS = [
  "user-agent",
  "referer",
  "x-forwarded-for",
  "x-forwarded-host",
  "origin",
  "host",
] as const;

class Collector {
  readonly out: UserInput[] = [];
  private readonly seen = new Set<string>();

  get full(): boolean {
    return this.out.length >= INPUT_LIMITS.maxLeaves;
  }

  add(source: InputSource, path: string, raw: string): void {
    if (this.full || raw.length === 0) return;
    const value =
      raw.length > INPUT_LIMITS.maxValueChars ? raw.slice(0, INPUT_LIMITS.maxValueChars) : raw;
    const key = `${source}\u0000${path}\u0000${value}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.out.push({ source, path, value });
  }
}

function join(prefix: string, key: string): string {
  return prefix === "" ? key : `${prefix}.${key}`;
}

function decodeOnce(value: string): string | null {
  if (!value.includes("%") && !value.includes("+")) return null;
  try {
    const decoded = decodeURIComponent(value.replace(/\+/g, " "));
    return decoded !== value ? decoded : null;
  } catch {
    return null;
  }
}

function looksLikeJson(value: string): boolean {
  const t = value.trimStart();
  return t.startsWith("{") || t.startsWith("[");
}

/** Adds a string leaf plus its decoded variants (URL-decoded once, JSON leaves). */
function addString(
  c: Collector,
  source: InputSource,
  path: string,
  value: string,
  jsonDepth: number,
): void {
  c.add(source, path, value);
  const decoded = decodeOnce(value);
  if (decoded !== null) c.add(source, path, decoded);
  if (
    jsonDepth < INPUT_LIMITS.maxJsonDepth &&
    value.length <= INPUT_LIMITS.maxValueChars &&
    looksLikeJson(value)
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return;
    }
    walk(c, source, path, parsed, 0, jsonDepth + 1, new WeakSet());
  }
}

function walk(
  c: Collector,
  source: InputSource,
  path: string,
  value: unknown,
  depth: number,
  jsonDepth: number,
  seen: WeakSet<object>,
): void {
  if (c.full) return;
  if (typeof value === "string") {
    addString(c, source, path, value, jsonDepth);
    return;
  }
  if (value === null || typeof value !== "object" || depth >= INPUT_LIMITS.maxObjectDepth) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && !c.full; i++) {
      walk(c, source, join(path, String(i)), value[i], depth + 1, jsonDepth, seen);
    }
    return;
  }
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return;
  for (const key of Object.keys(value)) {
    if (c.full) return;
    let child: unknown;
    try {
      child = (value as Record<string, unknown>)[key];
    } catch {
      continue; // throwing getter
    }
    walk(c, source, join(path, key), child, depth + 1, jsonDepth, seen);
  }
}

function parseCookieHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    let v = part.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1);
    if (name && !(name in out)) out[name] = v;
  }
  return out;
}

interface FrameworkRequest extends IncomingMessage {
  query?: unknown;
  body?: unknown;
  params?: unknown;
  cookies?: unknown;
}

function read(req: FrameworkRequest, key: "query" | "body" | "params" | "cookies"): unknown {
  try {
    return req[key];
  } catch {
    return undefined; // e.g. a throwing framework getter
  }
}

/**
 * Collects user-input string leaves from a request: query, body, params, cookies, selected
 * headers and URL path segments, with decoded variants. Bounded by {@link INPUT_LIMITS}.
 */
export function extractInputs(
  req: IncomingMessage,
  framework: FrameworkInputs | null = null,
): UserInput[] {
  const c = new Collector();
  const raw = req as FrameworkRequest;
  // framework adapters' parsed inputs win over fields on the raw request
  const r: FrameworkRequest = framework
    ? (Object.assign(Object.create(raw), {
        ...(framework.query !== undefined ? { query: framework.query } : {}),
        ...(framework.body !== undefined ? { body: framework.body } : {}),
        ...(framework.params !== undefined ? { params: framework.params } : {}),
      }) as FrameworkRequest)
    : raw;
  const url = requestUrl(req);
  const q = url.indexOf("?");
  const pathPart = q === -1 ? url : url.slice(0, q);

  const query = read(r, "query");
  if (query !== null && typeof query === "object") {
    walk(c, "query", "", query, 0, 0, new WeakSet());
  } else if (q !== -1) {
    for (const [k, v] of new URLSearchParams(url.slice(q + 1))) addString(c, "query", k, v, 0);
  }

  const body = read(r, "body");
  if (typeof body === "string") addString(c, "body", "", body, 0);
  else walk(c, "body", "", body, 0, 0, new WeakSet());

  walk(c, "params", "", read(r, "params"), 0, 0, new WeakSet());

  const cookies = read(r, "cookies");
  if (cookies !== null && typeof cookies === "object")
    walk(c, "cookies", "", cookies, 0, 0, new WeakSet());
  else if (typeof req.headers?.cookie === "string") {
    walk(c, "cookies", "", parseCookieHeader(req.headers.cookie), 0, 0, new WeakSet());
  }

  for (const name of INPUT_HEADERS) {
    const v = req.headers?.[name];
    if (typeof v === "string") addString(c, "headers", name, v, 0);
    else if (Array.isArray(v)) {
      for (const [i, item] of v.entries()) addString(c, "headers", `${name}.${i}`, item, 0);
    }
  }

  const segments = pathPart.split("/").filter((s) => s.length > 0);
  for (const [i, segment] of segments.entries()) {
    addString(c, "url", `segments.${i}`, segment, INPUT_LIMITS.maxJsonDepth);
  }

  return c.out;
}
