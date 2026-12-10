import type { InputSource } from "@patchborn/shared";
import type { RequestContext } from "../context/request-context.js";

/** A request value that is an object with `$`-prefixed keys (a MongoDB operator object). */
export interface OperatorInput {
  source: InputSource;
  path: string;
  value: object;
  /** Canonical JSON (sorted keys, ≤ 4 KB) for structural matching. */
  json: string;
}

const LIMITS = { maxDepth: 10, maxNodes: 500, maxJsonChars: 4096, maxResults: 50 } as const;

/** Stable JSON with sorted object keys; null when larger than `max` characters. */
export function canonicalJson(value: unknown, max: number = LIMITS.maxJsonChars): string | null {
  let out = "";
  let nodes = 0;
  const walk = (v: unknown, depth: number): boolean => {
    if (++nodes > 5000 || depth > 20 || out.length > max) return false;
    if (v === null || typeof v !== "object") {
      out += v === undefined ? "null" : (JSON.stringify(v) ?? "null");
      return true;
    }
    if (Array.isArray(v)) {
      out += "[";
      for (let i = 0; i < v.length; i++) {
        if (i) out += ",";
        if (!walk(v[i], depth + 1)) return false;
      }
      out += "]";
      return true;
    }
    const keys = Object.keys(v).sort();
    out += "{";
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i] as string;
      if (i) out += ",";
      out += `${JSON.stringify(k)}:`;
      let child: unknown;
      try {
        child = (v as Record<string, unknown>)[k];
      } catch {
        return false;
      }
      if (!walk(child, depth + 1)) return false;
    }
    out += "}";
    return true;
  };
  // total: values JSON cannot represent (BigInt) or hostile objects (throwing Proxy traps)
  // give null instead of an exception that would switch detection off for the whole call
  try {
    return walk(value, 0) && out.length <= max ? out : null;
  } catch {
    return null;
  }
}

/** True when `obj` has an own key starting with `$`. Never throws (hostile Proxy → false). */
export function hasOperatorKey(obj: object): boolean {
  try {
    for (const k of Object.keys(obj)) if (k.startsWith("$")) return true;
  } catch {
    return false;
  }
  return false;
}

function collect(out: OperatorInput[], source: InputSource, root: unknown): void {
  let nodes = 0;
  const seen = new WeakSet<object>();
  const walk = (v: unknown, path: string, depth: number, jsonDepth: number) => {
    if (out.length >= LIMITS.maxResults || ++nodes > LIMITS.maxNodes || depth > LIMITS.maxDepth)
      return;
    if (typeof v === "string") {
      // JSON text an app may parse into a filter (e.g. ?filter={"$gt":""})
      const t = v.trimStart();
      if (
        jsonDepth < 2 &&
        v.length <= LIMITS.maxJsonChars &&
        (t.startsWith("{") || t.startsWith("[")) &&
        v.includes("$")
      ) {
        try {
          walk(JSON.parse(v), path, depth + 1, jsonDepth + 1);
        } catch {
          // not JSON
        }
      }
      return;
    }
    if (v === null || typeof v !== "object" || seen.has(v) || Buffer.isBuffer(v)) return;
    seen.add(v);
    if (!Array.isArray(v) && hasOperatorKey(v)) {
      const json = canonicalJson(v);
      if (json !== null) out.push({ source, path, value: v, json });
    }
    const entries: [string, unknown][] = Array.isArray(v)
      ? v.map((x, i) => [String(i), x])
      : Object.keys(v).map((k) => [k, safeGet(v, k)]);
    for (const [k, child] of entries)
      walk(child, path === "" ? k : `${path}.${k}`, depth + 1, jsonDepth);
  };
  walk(root, "", 0, 0);
}

function safeGet(o: object, k: string): unknown {
  try {
    return (o as Record<string, unknown>)[k];
  } catch {
    return undefined;
  }
}

/** Operator objects in parsed request fields (pure; used by getOperatorInputs and tests). */
export function collectOperatorInputs(fields: Fields): OperatorInput[] {
  const out: OperatorInput[] = [];
  collect(out, "query", fields.query);
  collect(out, "body", fields.body);
  collect(out, "params", fields.params);
  collect(out, "cookies", fields.cookies);
  return out;
}

export interface Fields {
  query?: unknown;
  body?: unknown;
  params?: unknown;
  cookies?: unknown;
}

/**
 * Operator objects in the request's parsed inputs (query, body, params, cookies), from the
 * framework adapter when present, else the raw request. Memoized per request.
 */
export function getOperatorInputs(ctx: RequestContext): readonly OperatorInput[] {
  const r = ctx.req as Fields;
  const f = ctx.framework;
  const key = [r.query, r.body, r.params, r.cookies, f?.query, f?.body, f?.params];
  if (ctx.operatorInputs && ctx.operatorInputsKey?.every((v, i) => v === key[i]))
    return ctx.operatorInputs;
  const out = collectOperatorInputs({
    query: f?.query ?? r.query,
    body: f?.body ?? r.body,
    params: f?.params ?? r.params,
    cookies: r.cookies,
  });
  ctx.operatorInputs = out;
  ctx.operatorInputsKey = key;
  return out;
}
