import { isIP } from "node:net";
import { decide } from "../decision.js";
import { ssrfResult } from "../detectors/ssrf.js";
import { PatchbornBlockedError } from "../errors.js";
import type { CorePatch } from "../patches.js";
import { getState, type SsrfGuard } from "../state.js";
import { isPrivateIp } from "../util/ip.js";
import { type AnyFunction, wrapMethod } from "../util/patch.js";

/**
 * Checks one resolved / connected address for an active guard. Returns the error to fail
 * the connection with in block mode, else null. Never throws (fail-open).
 */
export function checkAddress(guard: SsrfGuard, address: string): Error | null {
  const agent = getState().agent;
  try {
    if (!agent?.enabled || !isPrivateIp(address)) return null;
    const seen = guard.checked.get(address);
    if (seen !== undefined) return seen;
    const decision = decide(
      agent,
      guard.ctx,
      guard.sink,
      ssrfResult(guard.input, address, guard.url),
      guard.frames,
    );
    const blocked =
      decision.action === "block"
        ? new PatchbornBlockedError("ssrf", decision.event.fingerprint, decision.event.id)
        : null;
    guard.checked.set(address, blocked);
    return blocked;
  } catch (err) {
    agent?.internalError("ssrf guard", err);
    return null;
  }
}

/** Host argument of `socket.connect(options | port, host | path)`. */
function connectHost(args: readonly unknown[]): string | null {
  let first = args[0];
  if (Array.isArray(first)) first = first[0]; // normalized args from net.connect()
  if (first !== null && typeof first === "object") {
    const o = first as { host?: unknown; path?: unknown };
    if (typeof o.path === "string") return null; // IPC socket
    return typeof o.host === "string" ? o.host : "localhost";
  }
  if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
    return typeof args[1] === "string" ? args[1] : "localhost";
  }
  return null;
}

function addressesOf(address: unknown): string[] {
  if (typeof address === "string") return [address];
  if (Array.isArray(address)) {
    return address.map((a) =>
      typeof a === "string" ? a : String((a as { address?: unknown }).address),
    );
  }
  return [];
}

/**
 * Wraps a lookup callback so a blocked address fails the lookup. Node then reports it like a
 * DNS error (asynchronously, through the socket's normal error path), which also works when
 * the lookup function answers synchronously.
 */
function guardedCallback(guard: SsrfGuard, cb: (...r: unknown[]) => void) {
  return (err: unknown, address: unknown, family: unknown) => {
    if (!err) {
      for (const a of addressesOf(address)) {
        const blocked = checkAddress(guard, a);
        if (blocked !== null) {
          cb(blocked);
          return;
        }
      }
    }
    cb(err, address, family);
  };
}

/** Options object of `socket.connect(options)` / normalized `net.connect()` args, if any. */
function connectOptions(args: readonly unknown[]): { lookup?: unknown } | null {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];
  return first !== null && typeof first === "object" ? (first as { lookup?: unknown }) : null;
}

/**
 * Copy of a normalized `net.connect()` argument array with a new options object. Keeps the
 * array's symbol properties: Node marks normalized arguments with a private symbol.
 */
function withSymbols(arr: unknown[], options: unknown): unknown[] {
  const copy: unknown[] = [options, ...arr.slice(1)];
  const target = copy as unknown as Record<symbol, unknown>;
  const source = arr as unknown as Record<symbol, unknown>;
  for (const sym of Object.getOwnPropertySymbols(arr)) target[sym] = source[sym];
  return copy;
}

type Destroyable = {
  destroy(err: Error): void;
  on(e: string, fn: (...a: unknown[]) => void): void;
};

function wrapConnect(original: AnyFunction): AnyFunction {
  return function patchbornConnect(this: unknown, ...args: unknown[]): unknown {
    const guard = getState().ssrfGuard.getStore();
    let callArgs = args;
    if (guard !== undefined) {
      try {
        const socket = this as Destroyable;
        const host = connectHost(args);
        if (host !== null && isIP(host.replace(/^\[|\]$/g, "")) !== 0) {
          const blocked = checkAddress(guard, host.replace(/^\[|\]$/g, ""));
          if (blocked !== null) {
            process.nextTick(() => socket.destroy(blocked));
            return this;
          }
        } else if (host !== null) {
          // a custom lookup function bypasses the dns.lookup wrapper: guard it the same way
          // (on a copy of the options: the caller's object may be reused elsewhere)
          const opts = connectOptions(args);
          if (opts && typeof opts.lookup === "function") {
            const lookup = opts.lookup as AnyFunction;
            const guarded = {
              ...opts,
              lookup: function patchbornGuardedLookup(this: unknown, ...la: unknown[]) {
                const i = la.findIndex((a) => typeof a === "function");
                if (i !== -1) la[i] = guardedCallback(guard, la[i] as (...r: unknown[]) => void);
                return lookup.apply(this, la);
              },
            };
            callArgs = Array.isArray(args[0])
              ? [withSymbols(args[0] as unknown[], guarded), ...args.slice(1)]
              : [guarded, ...args.slice(1)];
          }
          // backstop: 'lookup' fires before the TCP connect starts
          socket.on("lookup", (err: unknown, address: unknown) => {
            if (err) return;
            for (const a of addressesOf(address)) {
              const blocked = checkAddress(guard, a);
              if (blocked !== null) {
                socket.destroy(blocked);
                return;
              }
            }
          });
        }
      } catch (err) {
        getState().agent?.internalError("net.connect guard", err);
        callArgs = args; // fail open: the original arguments, unchanged
      }
    }
    return original.apply(this, callArgs);
  };
}

function wrapLookup(original: AnyFunction): AnyFunction {
  return function patchbornLookup(this: unknown, ...args: unknown[]): unknown {
    const guard = getState().ssrfGuard.getStore();
    const cbIndex = args.findIndex((a) => typeof a === "function");
    if (guard === undefined || cbIndex === -1) return original.apply(this, args);
    const patched = [...args];
    patched[cbIndex] = guardedCallback(guard, args[cbIndex] as (...r: unknown[]) => void);
    return original.apply(this, patched);
  };
}

function wrapPromiseLookup(original: AnyFunction): AnyFunction {
  return function patchbornLookupPromise(this: unknown, ...args: unknown[]): unknown {
    const guard = getState().ssrfGuard.getStore();
    const result = original.apply(this, args);
    if (guard === undefined) return result;
    return (result as Promise<unknown>).then((value) => {
      const v = value as { address?: unknown } | unknown[];
      for (const a of addressesOf(Array.isArray(v) ? v : (v as { address?: unknown }).address)) {
        const blocked = checkAddress(guard, a);
        if (blocked !== null) throw blocked;
      }
      return value;
    });
  };
}

/** Connect-time SSRF guard: net.Socket.prototype.connect, dns.lookup, dns.promises.lookup. */
export const netGuardPatch: CorePatch = {
  name: "net-guard",
  apply() {
    const net = process.getBuiltinModule("node:net") as { Socket: { prototype: object } };
    wrapMethod(net.Socket.prototype, "connect", wrapConnect);
    const dns = process.getBuiltinModule("node:dns") as { promises: object } & object;
    wrapMethod(dns, "lookup", wrapLookup);
    wrapMethod(dns.promises, "lookup", wrapPromiseLookup);
  },
};
