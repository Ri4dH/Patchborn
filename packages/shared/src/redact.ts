/**
 * Redaction rules shared by the SDK and the cloud (docs/09 §Redaction rules).
 * The cloud re-applies them as defense in depth, so `redact` must be idempotent.
 *
 * All regexes use bounded quantifiers where backtracking is possible, so masking is linear
 * in the input. Callers still bound their input: the snippet helpers cap it at
 * {@link MAX_SCAN_CHARS} before masking.
 */

import { BRAND } from "./brand.js";

/** Maximum length of a redacted input snippet. */
export const INPUT_SNIPPET_MAX = 256;
/** Maximum length of a redacted operation snippet (window around the occurrence). */
export const OPERATION_SNIPPET_MAX = 160;
/** Text longer than this is cut before masking (matches the SDK's 4 KB per-value cap). */
export const MAX_SCAN_CHARS = 4096;

const ELLIPSIS = "…";

const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const KEY_VALUE_RE =
  /((?:password|passwd|token|api[_-]?key|secret)[\w-]{0,32}["']?\s{0,8}[=:]\s{0,8}["']?)([^\s&"',;]+)/gi;
// Quantifiers are bounded (RFC 5321 limits) so long runs without "@" stay linear.
const EMAIL_RE =
  /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{0,63}@([A-Za-z0-9])[A-Za-z0-9-]{0,62}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.([A-Za-z]{2,24})\b/g;
const CARD_RE = /\b(?:\d[ -]?){12,18}\d\b/g;
const SECRET_RUN_RE = /[A-Za-z0-9+/=_-]{32,}/g;
const HEX_RE = /^[0-9a-fA-F]+$/;

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Trailing token characters swallowed by a named prefix so no tail is left unmasked. */
const TAIL = "[A-Za-z0-9+/=_-]*";

/**
 * Well-known credential formats, masked by their prefix so they never depend on the
 * entropy heuristic (ADR-0003). Each pattern also swallows the rest of the token run.
 */
const NAMED_SECRET_RE = new RegExp(
  [
    // AWS access key ids (long-term and temporary)
    `\\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|AROA|APKA)[0-9A-Z]{16}${TAIL}`,
    // GitHub tokens: classic, OAuth, user-to-server, server-to-server, refresh, fine-grained
    `\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}${TAIL}`,
    `\\bgithub_pat_[A-Za-z0-9_]{20,}${TAIL}`,
    // Stripe secret, restricted and publishable keys, webhook secrets
    `\\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}${TAIL}`,
    `\\bwhsec_[A-Za-z0-9]{16,}${TAIL}`,
    // Slack tokens (bot, user, app, refresh, config)
    `\\bxox[abeposr]-[A-Za-z0-9-]{8,}${TAIL}`,
    // Our own SDK tokens
    `${escapeRe(BRAND.tokenPrefixLive)}[A-Za-z0-9_-]{8,}${TAIL}`,
    `${escapeRe(BRAND.tokenPrefixTest)}[A-Za-z0-9_-]{8,}${TAIL}`,
  ].join("|"),
  "g",
);

/** PEM private-key blocks; an unterminated block (cut snippet) is masked to the end. */
const PEM_PRIVATE_KEY_RE =
  /-----BEGIN[A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END[A-Z ]{0,40}PRIVATE KEY-----|$)/g;

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Entropy heuristic for runs of >= 32 base64/base64url characters (ADR-0003):
 * hex runs; runs mixing upper case, lower case and digits (base64); and runs of
 * lower-case letters with digits and no `/` (base64url tokens). Paths without digits and
 * plain words stay readable so attack evidence survives.
 */
function looksLikeSecret(run: string): boolean {
  if (HEX_RE.test(run)) return true;
  const upper = /[A-Z]/.test(run);
  const lower = /[a-z]/.test(run);
  const digit = /[0-9]/.test(run);
  if (upper && lower && digit) return true;
  return !upper && lower && digit && !run.includes("/");
}

/** Masks a whole secret-looking run, or the secret-looking `/`-separated segments of a path. */
function maskRun(run: string): string {
  if (looksLikeSecret(run)) return "[secret]";
  if (!run.includes("/")) return run;
  return run
    .split("/")
    .map((seg) => (seg.length >= 32 && looksLikeSecret(seg) ? "[secret]" : seg))
    .join("/");
}

/**
 * Masks private-key blocks, well-known credential formats, emails, JWTs, long hex/base64
 * secrets, card numbers and password/token/api_key values. Does not truncate. Input must be bounded by the caller (see module docs).
 */
export function redact(text: string): string {
  return text
    .replace(PEM_PRIVATE_KEY_RE, "[private-key]")
    .replace(NAMED_SECRET_RE, "[secret]")
    .replace(JWT_RE, "[jwt]")
    .replace(KEY_VALUE_RE, (_m, key: string) => `${key}[redacted]`)
    .replace(
      EMAIL_RE,
      (_m, local: string, domain: string, tld: string) => `${local}***@${domain}***.${tld}`,
    )
    .replace(CARD_RE, (m) => (luhnValid(m.replace(/[ -]/g, "")) ? "[card]" : m))
    .replace(SECRET_RUN_RE, maskRun);
}

/** Truncates to `max` UTF-16 code units (ellipsis included), never splitting a surrogate pair. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max - ELLIPSIS.length;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end) + ELLIPSIS;
}

function redactSnippet(text: string, max: number): string {
  return truncate(redact(text.slice(0, MAX_SCAN_CHARS)), max);
}

/** Redacts and truncates a matched user-input value (≤ 256 chars). */
export function redactInputSnippet(text: string): string {
  return redactSnippet(text, INPUT_SNIPPET_MAX);
}

/** Redacts and truncates an operation window, e.g. part of a SQL query (≤ 160 chars). */
export function redactOperationSnippet(text: string): string {
  return redactSnippet(text, OPERATION_SNIPPET_MAX);
}
