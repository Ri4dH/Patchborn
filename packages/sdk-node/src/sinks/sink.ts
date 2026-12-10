import type { Agent } from "../agent.js";
import { ALLOW, type Decision, inspect, type Operation } from "../decision.js";
import { PatchbornBlockedError } from "../errors.js";
import { canonicalJson } from "../inputs/operators.js";
import { getState } from "../state.js";
import type { AnyFunction } from "../util/patch.js";

/** How a patched function reports a failure. */
export type CallingConvention = "sync" | "promise" | "callback";

/** Description of one sink (docs/04 §Sinks). */
export interface SinkSpec {
  /** Stable sink name used in fingerprints, e.g. "pg.Client.query". */
  name: string;
  /** Driver family; nested client calls made by a pool wrapper of the same family skip. */
  family: string;
  /** "pool" wrappers mark their continuation; "client" wrappers skip marked nested calls. */
  level: "pool" | "client";
  /** Builds the operation from the call arguments; null when not inspectable. */
  extract(args: readonly unknown[], self: unknown): Operation | null;
  /** Convention used to deliver a block for these arguments. */
  convention(args: readonly unknown[]): CallingConvention;
}

/** Text identifying an operation for nested-call suppression. */
function operationText(op: Operation): string {
  switch (op.kind) {
    case "sql":
      return op.text;
    case "shell":
      return op.command;
    case "path":
      return op.paths.join("\u0000");
    case "url":
      return op.url;
    case "nosql":
      return canonicalJson(op.filters, 8192) ?? "";
    case "llm":
      return op.texts.join("\u0000");
    case "argv":
      return [op.file, ...op.args].join("\u0000");
  }
}

function lastFunctionIndex(args: readonly unknown[]): number {
  for (let i = args.length - 1; i >= 0; i--) if (typeof args[i] === "function") return i;
  return -1;
}

/** Delivers a block in the function's own calling convention (docs/04 §Sinks). */
export function blockResult(
  convention: CallingConvention,
  err: Error,
  args: readonly unknown[],
): unknown {
  if (convention === "promise") return Promise.reject(err);
  if (convention === "callback") {
    const cb = args[lastFunctionIndex(args)] as ((e: Error) => void) | undefined;
    if (cb) {
      process.nextTick(cb, err);
      return undefined;
    }
  }
  throw err;
}

/** Symbol under which a sink wrapper exposes its spec (fuzz harness). */
export const SINK_SPEC = Symbol("sinkSpec");

/**
 * Wraps a sink with the fail-open pattern: any internal error → the original runs with
 * identical arguments and `internalErrors` is incremented.
 */
export function wrapSink(spec: SinkSpec, original: AnyFunction): AnyFunction {
  const wrapped = function patchbornSink(this: unknown, ...args: unknown[]): unknown {
    const state = getState();
    let agent: Agent | null = null;
    let decision: Decision = ALLOW;
    let op: Operation | null = null;
    let convention: CallingConvention = "sync";
    let scopeText: string | null = null;
    try {
      agent = state.agent;
      const ctx = state.als.getStore();
      if (agent?.enabled && ctx !== undefined) {
        agent.counters.sinkCalls++;
        op = spec.extract(args, this);
        const scope = state.sinkScope.getStore();
        const nested =
          spec.level === "client" &&
          op !== null &&
          scope?.family === spec.family &&
          scope.text === operationText(op);
        if (op !== null && !nested) {
          decision = inspect(agent, ctx, spec.name, op);
          if (decision.action === "block") convention = spec.convention(args);
        }
        if (spec.level === "pool" && op !== null) scopeText = operationText(op);
      }
    } catch (err) {
      agent?.internalError(spec.name, err);
      decision = ALLOW;
      scopeText = null;
    }
    if (decision.action === "block") {
      return blockResult(
        convention,
        new PatchbornBlockedError(
          decision.event.detector,
          decision.event.fingerprint,
          decision.event.id,
        ),
        args,
      );
    }
    if (scopeText !== null) {
      const text = scopeText;
      return state.sinkScope.run({ family: spec.family, text }, () => original.apply(this, args));
    }
    return original.apply(this, args);
  };
  // introspection for the wrapper fuzz harness (fuzz/); not enumerable
  Object.defineProperty(wrapped, SINK_SPEC, { value: spec });
  return wrapped;
}
