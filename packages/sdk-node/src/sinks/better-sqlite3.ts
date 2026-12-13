import type { LibraryPatch } from "../hooks/libraries.js";
import { wrapMethod } from "../util/patch.js";
import { type SinkSpec, wrapSink } from "./sink.js";
import { sqlOperation } from "./sql-args.js";

/**
 * SQLite text is lexed with the Postgres rules: both use `''` to escape quotes, no backslash
 * escapes and `"…"` identifiers. SQLite's extra identifier quotes (`[…]`, backticks) lex as
 * operators, so input inside them counts as crossing tokens: identifier injection, flagged.
 */
const spec = (method: "prepare" | "exec"): SinkSpec => ({
  name: `better-sqlite3.${method}`,
  family: "better-sqlite3",
  level: "client",
  extract: (args) => sqlOperation("postgres", args[0]),
  convention: () => "sync",
});

/** `better-sqlite3`: Database.prototype.prepare and .exec (synchronous; docs/04 §Sinks). */
export const betterSqlite3Patch: LibraryPatch = {
  module: "better-sqlite3",
  files: ["better-sqlite3"],
  patch(exports) {
    const proto = (exports as { prototype?: object } | null)?.prototype;
    if (!proto) return;
    for (const m of ["prepare", "exec"] as const) wrapMethod(proto, m, (o) => wrapSink(spec(m), o));
  },
};
