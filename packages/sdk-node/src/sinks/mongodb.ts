import type { LibraryPatch } from "../hooks/libraries.js";
import { wrapMethod } from "../util/patch.js";
import { type SinkSpec, wrapSink } from "./sink.js";

/** Collection methods and where their filters / updates are (MongoDB Node driver 5–7). */
const METHODS: Record<string, (args: readonly unknown[]) => unknown[]> = {
  find: (a) => [a[0]],
  findOne: (a) => [a[0]],
  countDocuments: (a) => [a[0]],
  count: (a) => [a[0]],
  distinct: (a) => [a[1]],
  deleteOne: (a) => [a[0]],
  deleteMany: (a) => [a[0]],
  updateOne: (a) => [a[0], a[1]],
  updateMany: (a) => [a[0], a[1]],
  replaceOne: (a) => [a[0]],
  findOneAndUpdate: (a) => [a[0], a[1]],
  findOneAndReplace: (a) => [a[0]],
  findOneAndDelete: (a) => [a[0]],
  aggregate: (a) => (Array.isArray(a[0]) ? a[0] : []),
};
/** These return a cursor synchronously; the others return a promise (or take a callback). */
const SYNC = new Set(["find", "aggregate"]);

function spec(method: string): SinkSpec {
  const extract = METHODS[method] as (args: readonly unknown[]) => unknown[];
  return {
    name: `mongodb.Collection.${method}`,
    family: "mongodb",
    level: "client",
    extract: (args) => {
      const filters = extract(args).filter((f) => f !== null && typeof f === "object");
      return filters.length > 0 ? { kind: "nosql", filters } : null;
    },
    convention: (args) =>
      SYNC.has(method)
        ? "sync"
        : typeof args[args.length - 1] === "function"
          ? "callback"
          : "promise",
  };
}

function patchCollection(ctor: unknown): void {
  const proto = (ctor as { prototype?: object } | null)?.prototype;
  if (!proto) return;
  for (const m of Object.keys(METHODS)) {
    if (typeof (proto as Record<string, unknown>)[m] === "function")
      wrapMethod(proto, m, (o) => wrapSink(spec(m), o));
  }
}

/**
 * `mongodb` (and Mongoose, which calls the driver): Collection.prototype query methods
 * (docs/05 §NoSQL, M6.3). Hooks the internal collection file too (ESM imports).
 */
export const mongodbPatch: LibraryPatch = {
  module: "mongodb",
  files: ["mongodb", "mongodb/lib/collection"],
  patch(exports) {
    patchCollection((exports as { Collection?: unknown }).Collection);
  },
};
