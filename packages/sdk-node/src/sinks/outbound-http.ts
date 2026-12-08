import type { Agent } from "../agent.js";
import { ALLOW, type Decision, decide } from "../decision.js";
import { analyzeUrl } from "../detectors/ssrf.js";
import { PatchbornBlockedError } from "../errors.js";
import { getInputs } from "../inputs/index.js";
import type { CorePatch } from "../patches.js";
import { captureAppFrames } from "../stack/capture.js";
import { getState, type SsrfGuard } from "../state.js";
import { type AnyFunction, inheritIdentity, isWrapped, wrapMethod } from "../util/patch.js";
import { blockResult, type CallingConvention } from "./sink.js";

type UrlOf = (args: readonly unknown[]) => string | null;

/** URL of `http(s).request/get(url?, options?, cb?)`. */
function requestUrl(defaultProtocol: string): UrlOf {
  return (args) => {
    const first = args[0];
    let base: string | null = null;
    if (typeof first === "string") base = first;
    else if (first instanceof URL) base = first.href;
    const opts = (base === null ? first : args[1]) as Record<string, unknown> | undefined;
    if (opts === null || typeof opts !== "object" || typeof opts === "function") return base;
    const host = (opts.hostname ?? opts.host) as unknown;
    if (typeof host !== "string") return base;
    const protocol = typeof opts.protocol === "string" ? opts.protocol : defaultProtocol;
    const port =
      typeof opts.port === "number" || typeof opts.port === "string" ? `:${opts.port}` : "";
    const path = typeof opts.path === "string" ? opts.path : "/";
    const h = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    return `${protocol}//${h}${port}${path}`;
  };
}

/** URL of `fetch(input, init)`: string, URL or Request. */
const fetchUrl: UrlOf = (args) => {
  const first = args[0];
  if (typeof first === "string") return first;
  if (first instanceof URL) return first.href;
  const url = (first as { url?: unknown } | null)?.url;
  return typeof url === "string" ? url : null;
};

/**
 * Outbound-request wrapper (docs/04 §SSRF connect-time guard): IP literals and forbidden
 * names are decided now; a user-influenced hostname runs the original inside the SSRF guard
 * so DNS results and every socket connect (redirects, rebinding) are checked.
 */
function wrapOutbound(
  sink: string,
  urlOf: UrlOf,
  convention: CallingConvention,
  original: AnyFunction,
): AnyFunction {
  return function patchbornOutbound(this: unknown, ...args: unknown[]): unknown {
    const state = getState();
    let agent: Agent | null = null;
    let decision: Decision = ALLOW;
    let guard: SsrfGuard | null = null;
    try {
      agent = state.agent;
      const ctx = state.als.getStore();
      if (agent?.enabled && ctx !== undefined) {
        agent.counters.sinkCalls++;
        const url = urlOf(args);
        if (url !== null) {
          const analysis = analyzeUrl(
            { kind: "url", url, allowlist: agent.config.ssrfAllowlist },
            getInputs(ctx),
          );
          if (analysis.kind === "detect") decision = decide(agent, ctx, sink, analysis.result);
          else if (analysis.kind === "defer") {
            guard = {
              input: analysis.input,
              hostname: analysis.hostname,
              url,
              sink,
              ctx,
              frames: captureAppFrames(),
              checked: new Map(),
            };
          }
        }
      }
    } catch (err) {
      agent?.internalError(sink, err);
      decision = ALLOW;
      guard = null;
    }
    if (decision.action === "block") {
      return blockResult(
        convention,
        new PatchbornBlockedError("ssrf", decision.event.fingerprint, decision.event.id),
        args,
      );
    }
    if (guard !== null) return state.ssrfGuard.run(guard, () => original.apply(this, args));
    return original.apply(this, args);
  };
}

/** Outbound HTTP sinks: http(s).request/get and global fetch. */
export const outboundHttpPatch: CorePatch = {
  name: "outbound-http",
  apply() {
    const http = process.getBuiltinModule("node:http") as object;
    const https = process.getBuiltinModule("node:https") as object;
    for (const [mod, label, proto] of [
      [http, "http", "http:"],
      [https, "https", "https:"],
    ] as const) {
      for (const fn of ["request", "get"] as const) {
        wrapMethod(mod, fn, (o) => wrapOutbound(`${label}.${fn}`, requestUrl(proto), "sync", o));
      }
    }
    const g = globalThis as unknown as { fetch?: AnyFunction };
    const original = g.fetch;
    if (typeof original === "function" && !isWrapped(original)) {
      const wrapped = inheritIdentity(
        wrapOutbound("fetch", fetchUrl, "promise", original),
        original,
      );
      Object.defineProperty(globalThis, "fetch", {
        value: wrapped,
        writable: true,
        configurable: true,
        enumerable: false,
      });
    }
  },
};
