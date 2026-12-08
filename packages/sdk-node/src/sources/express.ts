import type { LibraryPatch } from "../hooks/libraries.js";

/**
 * Express adapter. Inputs and route templates are read lazily from `req` (`req.route`,
 * `req.baseUrl`, `req.query`, …), so no Express internals are patched; the hook only
 * records the framework version for heartbeats.
 */
export const expressPatch: LibraryPatch = {
  module: "express",
  files: ["express", "express/lib/express"],
  framework: true,
  patch() {
    // nothing to patch: presence is recorded by the hook registry
  },
};
