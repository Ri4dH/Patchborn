import type { RequestContext } from "../context/request-context.js";
import { extractInputs } from "./extract.js";
import type { UserInput } from "./types.js";

export type { UserInput } from "./types.js";

function identityKey(ctx: RequestContext): unknown[] {
  const r = ctx.req as unknown as Record<string, unknown>;
  try {
    return [r.body, r.params, r.cookies];
  } catch {
    return [];
  }
}

function sameKey(a: readonly unknown[] | null, b: readonly unknown[]): boolean {
  return a !== null && a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Inputs of the request, extracted on first use and memoized on the context. Re-extracted
 * when middleware replaced `req.body`, `req.params` or `req.cookies` since (e.g. a DB call
 * in a middleware before the body parser ran).
 */
export function getInputs(ctx: RequestContext): readonly UserInput[] {
  const key = identityKey(ctx);
  if (ctx.inputs === null || !sameKey(ctx.inputsKey, key)) {
    ctx.inputs = extractInputs(ctx.req);
    ctx.inputsKey = key;
  }
  return ctx.inputs;
}
