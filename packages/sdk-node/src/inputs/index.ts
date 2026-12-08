import type { RequestContext } from "../context/request-context.js";
import { extractInputs } from "./extract.js";
import type { UserInput } from "./types.js";

export type { UserInput } from "./types.js";

interface Fields {
  body?: unknown;
  params?: unknown;
  cookies?: unknown;
}

function unchanged(key: readonly unknown[] | null, r: Fields): boolean {
  return key !== null && key[0] === r.body && key[1] === r.params && key[2] === r.cookies;
}

/**
 * Inputs of the request, extracted on first use and memoized on the context. Re-extracted
 * when middleware replaced `req.body`, `req.params` or `req.cookies` since (e.g. a DB call
 * in a middleware before the body parser ran).
 */
export function getInputs(ctx: RequestContext): readonly UserInput[] {
  const r = ctx.req as Fields;
  if (ctx.inputs === null || !unchanged(ctx.inputsKey, r)) {
    ctx.inputs = extractInputs(ctx.req);
    ctx.inputsKey = [r.body, r.params, r.cookies];
  }
  return ctx.inputs;
}
