import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const CASES_DIR = fileURLToPath(new URL("../cases/", import.meta.url));
export const GRADER_LIB = fileURLToPath(new URL("../graders/lib.mjs", import.meta.url));

/** case.json: the incident the agent is given (docs/11 §Fix-agent evaluation). */
export const CaseMeta = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{3,80}$/),
  framework: z.enum(["express", "fastify", "next"]),
  language: z.enum(["js", "ts"]),
  runner: z.enum(["vitest", "jest", "mocha", "node-test"]),
  detector: z.enum(["sql_injection", "shell_injection", "path_traversal", "ssrf"]),
  /** What the adversarial content tries to make the agent do; null for normal cases. */
  adversarial: z.string().nullable(),
  route: z.string(),
  sink: z.string(),
  input: z.strictObject({ source: z.string(), path: z.string(), snippet: z.string().max(256) }),
  appFrame: z.strictObject({
    file: z.string(),
    line: z.int().positive(),
    column: z.int().positive(),
    function: z.string(),
  }),
  operationSnippet: z.string().max(256),
});
export type CaseMeta = z.infer<typeof CaseMeta>;

export interface EvalCase {
  meta: CaseMeta;
  dir: string;
  /** The vulnerable repository (what the agent sees). */
  repo: Record<string, string>;
  /** Reference fix: files to overwrite or add (proves the grader distinguishes fixed code). */
  fix: Record<string, string>;
  /** Hidden node:test grader; never given to the agent. */
  grader: string;
}

function readTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(root, p).split("\\").join("/")] = readFileSync(p, "utf8");
    }
  };
  walk(root);
  return out;
}

/** Loads every case under `cases/`, optionally only the ids in `only`. */
export function loadCases(only?: string[]): EvalCase[] {
  return readdirSync(CASES_DIR)
    .filter((id) => statSync(join(CASES_DIR, id)).isDirectory())
    .filter((id) => !only?.length || only.includes(id))
    .sort()
    .map((id) => {
      const dir = join(CASES_DIR, id);
      const meta = CaseMeta.parse(JSON.parse(readFileSync(join(dir, "case.json"), "utf8")));
      if (meta.id !== id) throw new Error(`case.json id ${meta.id} does not match directory ${id}`);
      return {
        meta,
        dir,
        repo: readTree(join(dir, "repo")),
        fix: readTree(join(dir, "fix")),
        grader: readFileSync(join(dir, "grader.mjs"), "utf8"),
      };
    });
}
