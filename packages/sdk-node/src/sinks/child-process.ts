import { promisify } from "node:util";
import type { ShellOperation } from "../detectors/shell.js";
import type { CorePatch } from "../patches.js";
import { type AnyFunction, wrapMethod } from "../util/patch.js";
import { type SinkSpec, wrapSink } from "./sink.js";

/** `exec`/`execSync`: the first argument is always a shell command line. */
function commandOp(args: readonly unknown[]): ShellOperation | null {
  return typeof args[0] === "string" ? { kind: "shell", command: args[0] } : null;
}

function optionsArg(args: readonly unknown[]): { shell?: unknown } | null {
  for (const a of args.slice(1)) {
    if (a !== null && typeof a === "object" && !Array.isArray(a)) return a as { shell?: unknown };
  }
  return null;
}

/**
 * `spawn*`/`execFile*`: inspected only with a truthy `shell` option, where Node joins file
 * and args with spaces into one command line (docs/04 §Sinks). Without a shell, argv
 * heuristics are M6 (monitor-only).
 */
function shellOptionOp(args: readonly unknown[]): ShellOperation | null {
  if (typeof args[0] !== "string" || !optionsArg(args)?.shell) return null;
  const argv = Array.isArray(args[1]) ? (args[1] as unknown[]).map(String) : [];
  return { kind: "shell", command: [args[0], ...argv].join(" ") };
}

const hasCallback = (args: readonly unknown[]): boolean =>
  args.some((a) => typeof a === "function");

function spec(name: string, extract: SinkSpec["extract"], async: boolean): SinkSpec {
  return {
    name: `child_process.${name}`,
    family: "child_process",
    level: "client",
    extract,
    convention: (args) => (async && hasCallback(args) ? "callback" : "sync"),
  };
}

/**
 * Re-creates Node's `util.promisify.custom` for exec/execFile on top of the wrapper (the
 * built-in one closes over the unpatched function).
 */
function promisifyCustom(wrapped: AnyFunction): (...args: unknown[]) => Promise<unknown> {
  return function patchbornPromisified(...args: unknown[]) {
    let child: unknown;
    const promise = new Promise((resolve, reject) => {
      child = wrapped(
        ...args,
        (
          err: (Error & { stdout?: unknown; stderr?: unknown }) | null,
          stdout: unknown,
          stderr: unknown,
        ) => {
          if (err) {
            err.stdout = stdout;
            err.stderr = stderr;
            reject(err);
          } else {
            resolve({ stdout, stderr });
          }
        },
      );
    });
    (promise as { child?: unknown }).child = child;
    return promise;
  };
}

function wrapWithPromisify(target: object, name: string, s: SinkSpec): void {
  wrapMethod(target, name, (original) => {
    const wrapped = wrapSink(s, original);
    Object.defineProperty(wrapped, promisify.custom, {
      value: promisifyCustom(wrapped),
      configurable: true,
      enumerable: false,
    });
    return wrapped;
  });
}

/** child_process sinks: exec, execSync, and spawn/execFile variants with `shell`. */
export const childProcessPatch: CorePatch = {
  name: "child_process",
  apply() {
    // the real CJS exports object (an ESM namespace object would be read-only)
    const target = process.getBuiltinModule("node:child_process") as object;
    wrapWithPromisify(target, "exec", spec("exec", commandOp, true));
    wrapMethod(target, "execSync", (o) => wrapSink(spec("execSync", commandOp, false), o));
    wrapWithPromisify(target, "execFile", spec("execFile", shellOptionOp, true));
    wrapMethod(target, "execFileSync", (o) =>
      wrapSink(spec("execFileSync", shellOptionOp, false), o),
    );
    wrapMethod(target, "spawn", (o) => wrapSink(spec("spawn", shellOptionOp, false), o));
    wrapMethod(target, "spawnSync", (o) => wrapSink(spec("spawnSync", shellOptionOp, false), o));
  },
};
