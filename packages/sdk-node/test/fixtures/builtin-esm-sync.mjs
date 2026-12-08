// Verifies that a builtin export patched with wrapMethod + syncBuiltinESMExports is seen
// through an ESM named import (docs/04 §Lifecycle).
import { createRequire, syncBuiltinESMExports } from "node:module";
import { hostname } from "node:os";

const require = createRequire(import.meta.url);
const os = require("node:os");
const original = [os.hostname.name, String(os.hostname.length)];
const { wrapMethod } = await import(process.env.PATCH_MODULE);
wrapMethod(
  os,
  "hostname",
  (original) =>
    function hostnameWrapper(...args) {
      return `wrapped:${original.apply(this, args)}`;
    },
);
syncBuiltinESMExports();
console.log(
  JSON.stringify({ named: hostname(), name: hostname.name, length: hostname.length, original }),
);
