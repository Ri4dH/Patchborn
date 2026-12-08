import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import { type AnyFunction, unwrap } from "./patch.js";

/**
 * Unpatched builtins, captured when the SDK module is evaluated. `unwrap` also recovers the
 * originals if another SDK copy (dual CJS/ESM package) already patched them, so the SDK
 * never inspects its own I/O (docs/04 §Reporter).
 */
export const originals = {
  readFileSync: unwrap(
    fs.readFileSync as unknown as AnyFunction,
  ) as unknown as typeof fs.readFileSync,
  existsSync: fs.existsSync,
  writeFile: unwrap(
    fs.promises.writeFile as unknown as AnyFunction,
  ) as unknown as typeof fs.promises.writeFile,
  rename: unwrap(
    fs.promises.rename as unknown as AnyFunction,
  ) as unknown as typeof fs.promises.rename,
  httpRequest: unwrap(http.request as unknown as AnyFunction) as unknown as typeof http.request,
  httpsRequest: unwrap(https.request as unknown as AnyFunction) as unknown as typeof https.request,
} as const;
