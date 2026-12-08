/**
 * Redaction rules shared by the SDK and the cloud (docs/09 §Redaction rules).
 * The cloud re-applies them as defense in depth, so `redact` must be idempotent.
 *
 * All regexes are linear in practice. The key=value rule can backtrack on long word
 * runs, so callers must bound their input: the snippet helpers cap it at
 * {@link MAX_SCAN_CHARS} before masking.
 */

/** Maximum length of a redacted input snippet. */
export const INPUT_SNIPPET_MAX = 256;
/** Maximum length of a redacted operation snippet (window around the occurrence). */
export const OPERATION_SNIPPET_MAX = 160;
/** Text longer than this is cut before masking (matches the SDK's 4 KB per-value cap). */
export const MAX_SCAN_CHARS = 4096;

const ELLIPSIS = "…";

const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const KEY_VALUE_RE =
  /((?:password|passwd|token|api[_-]?key|secret)[\w-]*["']?\s*[=:]\s*["']?)([^\s&"',;]+)/gi;
const EMAIL_RE =
  /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9])[A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.([A-Za-z]{2,})\b/g;
const CARD_RE = /\b(?:\d[ -]?){12,18}\d\b/g;
const SECRET_RUN_RE = /[A-Za-z0-9+/=_-]{32,}/g;
const HEX_RE = /^[0-9a-fA-F]+$/;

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

function looksLikeSecret(run: string): boolean {
  if (HEX_RE.test(run)) return true;
  return /[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run);
}

/**
 * Masks emails, JWTs, long hex/base64 secrets, card numbers and password/token/api_key
 * values. Does not truncate. Input must be bounded by the caller (see module docs).
 */
export function redact(text: string): string {
  return text
    .replace(JWT_RE, "[jwt]")
    .replace(KEY_VALUE_RE, (_m, key: string) => `${key}[redacted]`)
    .replace(
      EMAIL_RE,
      (_m, local: string, domain: string, tld: string) => `${local}***@${domain}***.${tld}`,
    )
    .replace(CARD_RE, (m) => (luhnValid(m.replace(/[ -]/g, "")) ? "[card]" : m))
    .replace(SECRET_RUN_RE, (m) => (looksLikeSecret(m) ? "[secret]" : m));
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
