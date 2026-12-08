import type { LibraryPatch } from "../hooks/libraries.js";
import { wrapMethod } from "../util/patch.js";
import { type SinkSpec, wrapSink } from "./sink.js";
import { sqlOperation } from "./sql-args.js";

/** Same sink name for Pool and Client so fingerprints do not depend on the call path. */
const SINK = "pg.Client.query";

const convention: SinkSpec["convention"] = (args) => {
  if (args.some((a) => typeof a === "function")) return "callback";
  const first = args[0] as { submit?: unknown } | null | undefined;
  if (first && typeof first === "object" && typeof first.submit === "function") return "sync";
  return "promise";
};

const clientSpec: SinkSpec = {
  name: SINK,
  family: "pg",
  level: "client",
  extract: (args) => sqlOperation("postgres", args[0]),
  convention,
};

const poolSpec: SinkSpec = { ...clientSpec, level: "pool" };

function patchPrototype(ctor: unknown, spec: SinkSpec): void {
  const proto = (ctor as { prototype?: object } | null)?.prototype;
  if (proto) wrapMethod(proto, "query", (o) => wrapSink(spec, o));
}

/** `pg`: Client.prototype.query (docs/04 §Sinks). Hooks the internal client file too. */
export const pgPatch: LibraryPatch = {
  module: "pg",
  files: ["pg", "pg/lib/client"],
  patch(exports, file) {
    if (file === "pg/lib/client") patchPrototype(exports, clientSpec);
    else patchPrototype((exports as { Client?: unknown }).Client, clientSpec);
  },
};

/** `pg-pool`: Pool.prototype.query runs in the caller's context (the pool queue may not). */
export const pgPoolPatch: LibraryPatch = {
  module: "pg-pool",
  files: ["pg-pool"],
  patch(exports) {
    patchPrototype(exports, poolSpec);
  },
};
