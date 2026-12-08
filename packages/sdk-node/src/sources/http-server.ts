import * as http from "node:http";
import * as https from "node:https";
import type { Agent } from "../agent.js";
import { createRequestContext } from "../context/request-context.js";
import type { CorePatch } from "../patches.js";
import { getState } from "../state.js";
import { type AnyFunction, wrapMethod } from "../util/patch.js";

function wrapEmit(agent: Agent, original: AnyFunction): AnyFunction {
  const { als } = getState();
  return function patchbornEmit(this: unknown, ...args: unknown[]): unknown {
    if (args[0] !== "request" || !agent.enabled) return original.apply(this, args);
    let ctx: ReturnType<typeof createRequestContext>;
    try {
      ctx = createRequestContext(
        args[1] as http.IncomingMessage,
        (args[2] as http.ServerResponse | undefined) ?? null,
      );
      agent.counters.requests++;
    } catch (err) {
      agent.internalError("http emit", err);
      return original.apply(this, args);
    }
    return als.run(ctx, () => original.apply(this, args));
  };
}

/**
 * Source patch: every `request` event of an http(s) server runs inside a request context
 * (docs/04 §Request context). Covers Express, Fastify and plain node:http.
 */
export const httpServerPatch: CorePatch = {
  name: "http.Server.emit",
  apply(agent) {
    wrapMethod(http.Server.prototype, "emit", (o) => wrapEmit(agent, o));
    wrapMethod(https.Server.prototype, "emit", (o) => wrapEmit(agent, o));
  },
};
