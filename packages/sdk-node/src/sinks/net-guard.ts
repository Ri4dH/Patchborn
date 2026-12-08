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

type Destroyable = {
  destroy(err: Error): void;
  on(e: string, fn: (...a: unknown[]) => void): void;
};

function wrapConnect(original: AnyFunction): AnyFunction {
  return function patchbornConnect(this: unknown, ...args: unknown[]): unknown {
    const guard = getState().ssrfGuard.getStore();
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
          // DNS happens inside connect; 'lookup' fires before the TCP connect starts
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
      }
    }
    return original.apply(this, args);
  };
}

function wrapLookup(original: AnyFunction): AnyFunction {
  return function patchbornLookup(this: unknown, ...args: unknown[]): unknown {
    const guard = getState().ssrfGuard.getStore();
    const cbIndex = args.findIndex((a) => typeof a === "function");
    if (guard === undefined || cbIndex === -1) return original.apply(this, args);
    const cb = args[cbIndex] as (...r: unknown[]) => void;
    const patched = [...args];
    patched[cbIndex] = (err: unknown, address: unknown, family: unknown) => {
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
