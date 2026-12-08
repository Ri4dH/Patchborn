import { BRAND } from "./brand.js";
import { ulid } from "./ids.js";

const RANDOM_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const TOKEN_RE = new RegExp(
  `^(?:${BRAND.tokenPrefixLive}|${BRAND.tokenPrefixTest})[0-9A-HJKMNP-TV-Z]{26}[A-Za-z0-9]{32}$`,
);

/** Number of leading characters stored and shown for a token (docs/09). */
export const TOKEN_DISPLAY_PREFIX = 12;

/** New SDK token: live/test prefix + 26-char ULID + 32 random chars (docs/09 §Secrets). */
export function newSdkToken(kind: "live" | "test"): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let random = "";
  for (const b of bytes) random += RANDOM_ALPHABET.charAt(b % RANDOM_ALPHABET.length);
  const prefix = kind === "live" ? BRAND.tokenPrefixLive : BRAND.tokenPrefixTest;
  return `${prefix}${ulid()}${random}`;
}

/** True for a well-formed SDK token. */
export function isSdkToken(value: string): boolean {
  return TOKEN_RE.test(value);
}

/** The part of a token that may be stored and displayed. */
export function tokenDisplayPrefix(token: string): string {
  return token.slice(0, TOKEN_DISPLAY_PREFIX);
}
