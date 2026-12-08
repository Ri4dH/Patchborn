import type { LibraryPatch } from "../hooks/libraries.js";
import { wrapMethod } from "../util/patch.js";
import { type SinkSpec, wrapSink } from "./sink.js";
import { sqlOperation } from "./sql-args.js";

const convention: SinkSpec["convention"] = (args) =>
  args.some((a) => typeof a === "function") ? "callback" : "sync";

function spec(method: "query" | "execute", level: SinkSpec["level"]): SinkSpec {
  return {
    name: `mysql2.Connection.${method}`,
    family: "mysql2",
    level,
    extract: (args) => sqlOperation("mysql", args[0]),
    convention,
  };
}

function patchClass(ctor: unknown, level: SinkSpec["level"]): void {
  const proto = (ctor as { prototype?: object } | null)?.prototype;
  if (!proto) return;
  for (const method of ["query", "execute"] as const) {
    wrapMethod(proto, method, (o) => wrapSink(spec(method, level), o));
  }
}

const POOL_FILES = new Set(["mysql2/lib/base/pool", "mysql2/lib/pool"]);

/**
 * `mysql2`: Connection and Pool `query`/`execute` (docs/04 §Sinks). The promise API wraps
 * the callback API, so it is covered. Pool-level wrappers inspect in the caller's context.
 */
export const mysql2Patch: LibraryPatch = {
  module: "mysql2",
  files: [
    "mysql2",
    "mysql2/lib/base/connection",
    "mysql2/lib/base/pool",
    "mysql2/lib/connection",
    "mysql2/lib/pool",
  ],
  patch(exports, file) {
    if (file === "mysql2") {
      const e = exports as { Connection?: unknown; Pool?: unknown };
      patchClass(e.Pool, "pool");
      patchClass(e.Connection, "client");
      return;
    }
    patchClass(exports, POOL_FILES.has(file) ? "pool" : "client");
  },
};
