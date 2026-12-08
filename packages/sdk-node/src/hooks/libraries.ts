import { join } from "node:path";
import type { Agent } from "../agent.js";
import { originals } from "../util/originals.js";

/**
 * A library patch applied when one of its files is first loaded. `files` are module-relative
 * names as reported by require-in-the-middle with `internals: true`, without extension,
 * e.g. `pg` (main) or `pg/lib/client`. Hooking an internal file catches libraries whose
 * main module was loaded through ESM `import` (which bypasses `require`).
 */
export interface LibraryPatch {
  /** npm package name, e.g. "pg". */
  module: string;
  /** Files whose load triggers `patch`. */
  files: readonly string[];
  /** Patches the module's exports in place. Must be idempotent. */
  patch(exports: unknown, file: string, agent: Agent): void;
  /** Reported as a framework (express, fastify, next) rather than a library. */
  framework?: boolean;
}

const registry: LibraryPatch[] = [];

/** Registers a library patch. Called by sink and source modules at install time. */
export function registerLibraryPatch(patch: LibraryPatch): void {
  if (!registry.some((p) => p.module === patch.module && p.files === patch.files)) {
    registry.push(patch);
  }
}

/** All registered patches. */
export function libraryPatches(): readonly LibraryPatch[] {
  return registry;
}

/** Normalizes a hook name: forward slashes, no `.js`/`.cjs`/`.mjs` extension. */
export function normalizeHookName(name: string): string {
  return name.replace(/\\/g, "/").replace(/\.(?:c|m)?js$/, "");
}

function readVersion(basedir: string | undefined): string {
  if (!basedir) return "unknown";
  try {
    const raw = originals.readFileSync(join(basedir, "package.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "version" in parsed) {
      const v = (parsed as { version: unknown }).version;
      if (typeof v === "string") return v;
    }
  } catch {
    // unreadable package.json: version unknown
  }
  return "unknown";
}

/**
 * Applies every patch matching `name` to `exports`. Used by both the CJS and ESM hooks.
 * Fail-open: a throwing patch is counted and the module is returned unchanged.
 */
export function onModuleLoad(
  agent: Agent,
  exports: unknown,
  rawName: string,
  basedir: string | undefined,
): void {
  const name = normalizeHookName(rawName);
  for (const p of registry) {
    if (!p.files.includes(name)) continue;
    try {
      p.patch(exports, name, agent);
      agent.recordLibrary(p.module, readVersion(basedir), p.framework === true);
    } catch (err) {
      agent.internalError(`patch ${name}`, err);
    }
  }
}

/** Unique npm module names that have patches. */
export function hookedModuleNames(): string[] {
  return [...new Set(registry.map((p) => p.module))];
}
