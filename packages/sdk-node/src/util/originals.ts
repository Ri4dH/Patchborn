import * as fs from "node:fs";

/**
 * Unpatched builtins captured when the SDK module is evaluated (before any patching), so
 * the SDK never inspects its own I/O.
 */
export const originals = {
  readFileSync: fs.readFileSync,
  existsSync: fs.existsSync,
} as const;
