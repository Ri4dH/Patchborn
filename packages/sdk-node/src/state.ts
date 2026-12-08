import { AsyncLocalStorage } from "node:async_hooks";
import type { Agent } from "./agent.js";
import type { RequestContext } from "./context/request-context.js";

/**
 * Process-wide SDK state. Stored on `globalThis` under a registered symbol so the CJS and
 * ESM builds (dual package) share one agent, one request context store and one set of
 * patches.
 */
export interface SdkState {
  installed: boolean;
  agent: Agent | null;
  als: AsyncLocalStorage<RequestContext>;
  /** Marks the async continuation of an inspected pool-level sink call (see sinks). */
  sinkScope: AsyncLocalStorage<SinkScope>;
  esmHooksInstalled: boolean;
}

/** Set while a pool-level wrapper calls through, so the nested client call is not re-inspected. */
export interface SinkScope {
  family: string;
  text: string;
}

const KEY = Symbol.for("patchborn.sdk.state");

/** Returns the shared SDK state, creating it on first use. */
export function getState(): SdkState {
  const g = globalThis as unknown as Record<symbol, SdkState | undefined>;
  let state = g[KEY];
  if (state === undefined) {
    state = {
      installed: false,
      agent: null,
      als: new AsyncLocalStorage<RequestContext>(),
      sinkScope: new AsyncLocalStorage<SinkScope>(),
      esmHooksInstalled: false,
    };
    Object.defineProperty(g, KEY, { value: state, enumerable: false });
  }
  return state;
}

/** The installed agent, or null when the SDK is not installed or disabled. */
export function getAgent(): Agent | null {
  return getState().agent;
}
