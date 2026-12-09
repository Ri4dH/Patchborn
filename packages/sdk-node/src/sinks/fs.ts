import { fileURLToPath } from "node:url";
import type { PathOperation } from "../detectors/path.js";
import type { CorePatch } from "../patches.js";
import { wrapMethod } from "../util/patch.js";
import { type CallingConvention, type SinkSpec, wrapSink } from "./sink.js";

/** fs functions inspected (docs/04 §Sinks). Two-path functions check both paths. */
const SINGLE_PATH = [
  "readFile",
  "writeFile",
  "appendFile",
  "open",
  "readdir",
  "unlink",
  "rm",
  "stat",
  "access",
] as const;
const TWO_PATHS = ["copyFile", "rename"] as const;
const STREAMS = ["createReadStream", "createWriteStream"] as const;

/** String form of a path argument (string, Buffer or file: URL); null for fds and others. */
export function pathArg(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  if (value instanceof URL) {
    try {
      return value.protocol === "file:" ? fileURLToPath(value) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function extractor(name: string, count: 1 | 2): SinkSpec["extract"] {
  return (args) => {
    const paths: string[] = [];
    for (let i = 0; i < count; i++) {
      const p = pathArg(args[i]);
      if (p !== null) paths.push(p);
    }
    return paths.length === 0 ? null : ({ kind: "path", paths, op: name } satisfies PathOperation);
  };
}

function spec(
  sink: string,
  name: string,
  count: 1 | 2,
  convention: CallingConvention,
  level: SinkSpec["level"],
): SinkSpec {
  return {
    name: sink,
    family: "fs",
    level,
    extract: extractor(name, count),
    convention: (args) =>
      convention === "callback" && !args.some((a) => typeof a === "function") ? "sync" : convention,
  };
}

/**
 * fs and fs/promises sinks: sync, callback, promise and stream variants. Streams are
 * "pool" level so their internal `fs.open` call is not inspected twice.
 */
export const fsPatch: CorePatch = {
  name: "fs",
  apply() {
    const fs = process.getBuiltinModule("node:fs") as Record<string, unknown> & object;
    const promises = process.getBuiltinModule("node:fs/promises") as object;
    for (const name of [...SINGLE_PATH, ...TWO_PATHS]) {
      const count = (TWO_PATHS as readonly string[]).includes(name) ? 2 : 1;
      wrapMethod(fs, name, (o) =>
        wrapSink(spec(`fs.${name}`, name, count, "callback", "client"), o),
      );
      wrapMethod(fs, `${name}Sync`, (o) =>
        wrapSink(spec(`fs.${name}Sync`, name, count, "sync", "client"), o),
      );
      wrapMethod(promises, name, (o) =>
        wrapSink(spec(`fs.promises.${name}`, name, count, "promise", "client"), o),
      );
    }
    for (const name of STREAMS) {
      wrapMethod(fs, name, (o) => wrapSink(spec(`fs.${name}`, name, 1, "sync", "pool"), o));
    }
  },
};

/** @internal Spec factory, exported for the wrapper fuzz harness (fuzz/). */
export const fsSinkSpec = spec;
