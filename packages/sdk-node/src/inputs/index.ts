import type { RequestContext } from "../context/request-context.js";
import { extractInputs } from "./extract.js";
import type { UserInput } from "./types.js";

export type { UserInput } from "./types.js";

interface Fields {
  body?: unknown;
  params?: unknown;
  cookies?: unknown;
}

function keyOf(ctx: RequestContext): unknown[] {
  const r = ctx.req as Fields;
  const f = ctx.framework;
  return [r.body, r.params, r.cookies, f, f?.body, f?.params, f?.query];
}

function unchanged(key: readonly unknown[] | null, next: unknown[]): boolean {
  return key !== null && key.length === next.length && key.every((v, i) => v === next[i]);
}

/**
 * Inputs of the request, extracted on first use and memoized on the context. Re-extracted
 * when middleware replaced `req.body`, `req.params` or `req.cookies` since (e.g. a DB call
 * in a middleware before the body parser ran).
 */
export function getInputs(ctx: RequestContext): readonly UserInput[] {
  const key = keyOf(ctx);
  if (ctx.inputs === null || !unchanged(ctx.inputsKey, key)) {
    ctx.inputs = extractInputs(ctx.req, ctx.framework);
    ctx.inputsKey = key;
  }
  return ctx.inputs;
}
