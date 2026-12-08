/**
 * ULID-based identifiers (docs/03 §Cross-cutting rules): IDs are prefixed ULIDs such as
 * `inc_01J…`. Uses Web Crypto so it works in Node and in browsers without dependencies.
 */

const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32
const TIME_LEN = 10;
const RANDOM_LEN = 16;

/** Prefixes used for entity identifiers. */
export const ID_PREFIXES = [
  "org",
  "usr",
  "app",
  "env",
  "tok",
  "inc",
  "fix",
  "vp",
  "det",
  "evt",
  "ins",
  "prb",
  "rpt",
] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

function encodeTime(ms: number): string {
  let out = "";
  let t = ms;
  for (let i = 0; i < TIME_LEN; i++) {
    out = ENCODING.charAt(t % 32) + out;
    t = Math.floor(t / 32);
  }
  return out;
}

function encodeRandom(): string {
  const bytes = new Uint8Array(RANDOM_LEN);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ENCODING.charAt(b % 32);
  return out;
}

/** Returns a 26-char ULID. Lexicographically sortable by creation time (ms). */
export function ulid(now: number = Date.now()): string {
  return encodeTime(now) + encodeRandom();
}

/** Returns a prefixed id, e.g. `newId("inc")` → `inc_01J9Z…`. */
export function newId(prefix: IdPrefix, now?: number): string {
  return `${prefix}_${ulid(now)}`;
}

/** Decodes the millisecond timestamp of a ULID (or prefixed id). Returns null if invalid. */
export function ulidTime(id: string): number | null {
  const raw = id.includes("_") ? id.slice(id.lastIndexOf("_") + 1) : id;
  if (raw.length !== TIME_LEN + RANDOM_LEN) return null;
  let t = 0;
  for (let i = 0; i < TIME_LEN; i++) {
    const v = ENCODING.indexOf(raw.charAt(i));
    if (v < 0) return null;
    t = t * 32 + v;
  }
  return t;
}
