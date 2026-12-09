import type { Agent } from "../agent.js";
import type { CorePatch } from "../patches.js";
import { getState } from "../state.js";
import { type AnyFunction, wrapMethod } from "../util/patch.js";

/**
 * Next.js App Router (and other web-standard `Request` handlers on Node) read the body
 * through `request.json()` / `text()` / `formData()`, so it never appears on the raw
 * `IncomingMessage`. Inside a request context, the resolved body is recorded as the
 * request's body input (M6.1). The original promise is returned unchanged.
 */
function wrapBodyReader(
  agent: Agent,
  original: AnyFunction,
  kind: "json" | "text" | "formData",
): AnyFunction {
  const { als } = getState();
  return function patchbornBody(this: unknown, ...args: unknown[]): unknown {
    const result = original.apply(this, args);
    try {
      const ctx = als.getStore();
      if (!ctx || !agent.enabled || !(result instanceof Promise)) return result;
      result.then(
        (value: unknown) => {
          try {
            let body: unknown = value;
            if (kind === "formData" && value && typeof (value as FormData).entries === "function") {
              body = Object.fromEntries(
                [...(value as FormData).entries()].filter(([, v]) => typeof v === "string"),
              );
            }
            ctx.framework = { ...ctx.framework, body };
          } catch (err) {
            agent.internalError("web request body", err);
          }
        },
        () => {},
      );
    } catch (err) {
      agent.internalError("web request body", err);
    }
    return result;
  };
}

export const webRequestPatch: CorePatch = {
  name: "Request body readers",
  apply(agent) {
    const proto = (globalThis as { Request?: { prototype: object } }).Request?.prototype;
    if (!proto) return;
    for (const kind of ["json", "text", "formData"] as const) {
      wrapMethod(proto as Record<string, unknown>, kind, (o) => wrapBodyReader(agent, o, kind));
    }
  },
};
