import { PAYLOADS, type Payload } from "./payloads.js";

export interface RouteInput {
  method: string;
  template: string;
  paramNames: string[];
}

export interface PlanEntry {
  method: string;
  /** Route template the entry targets (for coverage). */
  route: string;
  /** Path + query, relative to the base URL. */
  path: string;
  location: "path" | "query" | "body";
  param: string;
  payloadId: string;
  /** JSON body for body entries. */
  body?: Record<string, string>;
}

/** Common parameter names tried in query strings and bodies; route maps store only path params. */
export const COMMON_PARAMS = [
  "q",
  "search",
  "query",
  "sort",
  "order",
  "id",
  "name",
  "file",
  "path",
  "url",
  "page",
  "filter",
] as const;
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const PLACEHOLDER = "1";

/** Fills a route template (`/users/:id`, `/files/*`) with placeholders, one param replaced. */
function fill(template: string, param: string | null, value: string): string {
  return template
    .split("/")
    .map((seg) => {
      if (seg.startsWith(":")) {
        const name = seg
          .slice(1)
          .replace(/[?+*]$/, "")
          .replace(/\(.*\)$/, "");
        return encodeURIComponent(name === param ? value : PLACEHOLDER);
      }
      if (seg === "*") return param === "*" ? encodeURIComponent(value) : PLACEHOLDER;
      return seg;
    })
    .join("/");
}

/**
 * Attack plan from the route map (docs/08): path params first (they are known to exist),
 * then common query names for GET routes, then JSON bodies for mutating routes when
 * allowed. Deterministic and capped at `maxRequests`.
 */
export function buildPlan(
  routes: RouteInput[],
  opts: { allowMutatingMethods: boolean; maxRequests: number },
  payloads: readonly Payload[] = PAYLOADS,
): PlanEntry[] {
  const usable = routes
    .map((r) => ({ ...r, method: r.method.toUpperCase() }))
    .filter((r) => SAFE_METHODS.has(r.method) || opts.allowMutatingMethods)
    .sort((a, b) => a.template.localeCompare(b.template) || a.method.localeCompare(b.method));
  const out: PlanEntry[] = [];
  const add = (e: PlanEntry) => {
    if (out.length < opts.maxRequests) out.push(e);
  };
  for (const r of usable) {
    for (const p of r.paramNames)
      for (const pl of payloads)
        add({
          method: r.method,
          route: r.template,
          path: fill(r.template, p, pl.value),
          location: "path",
          param: p,
          payloadId: pl.id,
        });
  }
  for (const r of usable) {
    const path = fill(r.template, null, "");
    if (SAFE_METHODS.has(r.method)) {
      for (const name of COMMON_PARAMS)
        for (const pl of payloads)
          add({
            method: r.method,
            route: r.template,
            path: `${path}?${new URLSearchParams({ [name]: pl.value })}`,
            location: "query",
            param: name,
            payloadId: pl.id,
          });
    } else {
      for (const name of COMMON_PARAMS)
        for (const pl of payloads)
          add({
            method: r.method,
            route: r.template,
            path,
            location: "body",
            param: name,
            payloadId: pl.id,
            body: { [name]: pl.value },
          });
    }
  }
  return out;
}
