// Helpers for the deterministic corpus generators (docs/11 §Corpora).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const CORPORA_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../tests/corpora");

/** Seeded PRNG (mulberry32) so regenerated corpora are byte-identical. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (r, list) => list[Math.floor(r() * list.length)];

/** Writes a corpus file: header lines (`# key: value`) then one payload per line. */
export function writeCorpus(relPath, header, lines) {
  const unique = [...new Set(lines)].filter(
    (l) => l.length > 0 && !l.includes("\n") && !l.includes("\r"),
  );
  const file = join(CORPORA_DIR, relPath);
  mkdirSync(dirname(file), { recursive: true });
  const head = Object.entries(header).map(([k, v]) => `# ${k}: ${v}`);
  writeFileSync(file, `${[...head, ...unique].join("\n")}\n`);
  return unique.length;
}

/** Case-swapped variant: SELECT → SeLeCt. */
export function mixCase(s) {
  let i = 0;
  return s.replace(/[a-z]/gi, (c) => (i++ % 2 ? c.toLowerCase() : c.toUpperCase()));
}
