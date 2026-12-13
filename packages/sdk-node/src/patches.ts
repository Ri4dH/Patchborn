import type { Agent } from "./agent.js";
import type { LibraryPatch } from "./hooks/libraries.js";
import { betterSqlite3Patch } from "./sinks/better-sqlite3.js";
import { childProcessPatch } from "./sinks/child-process.js";
import { fsPatch } from "./sinks/fs.js";
import { anthropicPatch, openaiPatch } from "./sinks/llm.js";
import { mongodbPatch } from "./sinks/mongodb.js";
import { mysql2Patch } from "./sinks/mysql2.js";
import { netGuardPatch } from "./sinks/net-guard.js";
import { outboundHttpPatch } from "./sinks/outbound-http.js";
import { pgPatch, pgPoolPatch } from "./sinks/pg.js";
import { expressPatch } from "./sources/express.js";
import { fastifyPatch } from "./sources/fastify.js";
import { httpServerPatch } from "./sources/http-server.js";
import { nextPatch } from "./sources/next.js";
import { webRequestPatch } from "./sources/web-request.js";

/** A patch on a Node core module, applied at install time. */
export interface CorePatch {
  name: string;
  apply(agent: Agent): void;
}

/** Core module patches, applied in order before `syncBuiltinESMExports`. */
export const CORE_PATCHES: readonly CorePatch[] = [
  httpServerPatch,
  fastifyPatch,
  webRequestPatch,
  childProcessPatch,
  fsPatch,
  outboundHttpPatch,
  netGuardPatch,
];

/** Library patches, applied when the library is first loaded (CJS or ESM). */
export const LIBRARY_PATCHES: readonly LibraryPatch[] = [
  expressPatch,
  nextPatch,
  pgPatch,
  pgPoolPatch,
  mysql2Patch,
  betterSqlite3Patch,
  mongodbPatch,
  anthropicPatch,
  openaiPatch,
];
