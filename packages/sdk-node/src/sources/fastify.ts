import * as dc from "node:diagnostics_channel";
import type { IncomingMessage } from "node:http";
import type { Agent } from "../agent.js";
import type { CorePatch } from "../patches.js";
import { getState } from "../state.js";

interface FastifyRequestLike {
  raw?: IncomingMessage;
  query?: unknown;
  params?: unknown;
  body?: unknown;
  routeOptions?: { url?: unknown };
  routerPath?: unknown;
}
type Done = (err?: Error) => void;
interface FastifyLike {
  version?: unknown;
  addHook(
    name: string,
    fn: (request: FastifyRequestLike, reply: unknown, done: Done) => void,
  ): unknown;
}

/**
 * Fastify 4/5 adapter (docs/04 §Request context, M6.1). Fastify keeps parsed inputs on its
 * own `request` object, not on the raw `IncomingMessage`, so every new instance (announced
 * on the `fastify.initialization` diagnostics channel, no monkey-patching) gets two hooks:
 * `onRequest` captures params, query and the route template; `preValidation` adds the
 * parsed body. Both are added first, so they run before the app's own hooks of that stage.
 */
export function attachFastify(agent: Agent, app: FastifyLike): void {
  const { als } = getState();
  const capture = (request: FastifyRequestLike, withBody: boolean) => {
    const ctx = als.getStore();
    if (!ctx) return;
    ctx.framework = {
      ...ctx.framework,
      query: request.query,
      params: request.params,
      ...(withBody ? { body: request.body } : {}),
    };
    const route = request.routeOptions?.url ?? request.routerPath;
    if (typeof route === "string" && request.raw) {
      (request.raw as IncomingMessage & { __patchbornRoute?: string }).__patchbornRoute = route;
    }
  };
  const hook =
    (withBody: boolean) =>
    (request: FastifyRequestLike, _reply: unknown, done: Done): void => {
      try {
        if (agent.enabled) capture(request, withBody);
      } catch (err) {
        agent.internalError("fastify hook", err);
      }
      done();
    };
  app.addHook("onRequest", hook(false));
  app.addHook("preValidation", hook(true));
  agent.recordLibrary("fastify", typeof app.version === "string" ? app.version : "unknown", true);
}

let subscribed: ((message: unknown) => void) | null = null;

export const fastifyPatch: CorePatch = {
  name: "fastify (diagnostics_channel)",
  apply(agent) {
    if (subscribed) return;
    subscribed = (message: unknown) => {
      try {
        const app = (message as { fastify?: FastifyLike } | null)?.fastify;
        if (app && typeof app.addHook === "function") attachFastify(agent, app);
      } catch (err) {
        agent.internalError("fastify init", err);
      }
    };
    dc.subscribe("fastify.initialization", subscribed);
  },
};
