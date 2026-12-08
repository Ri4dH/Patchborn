/** Delimiters for attacker-controlled data in anything an LLM reads (CLAUDE.md invariant 9). */
export const UNTRUSTED_OPEN = "<<<UNTRUSTED_ATTACKER_DATA";
export const UNTRUSTED_CLOSE = "UNTRUSTED_ATTACKER_DATA>>>";
const MAX = 256;

/**
 * Wraps attacker data: truncated to 256 chars, control characters made visible, and any
 * copy of the delimiters inside it defused so the payload cannot close the block early.
 */
export function wrapUntrusted(value: string): string {
  let v = value.slice(0, MAX);
  v = v.replace(/UNTRUSTED_ATTACKER_DATA/gi, "UNTRUSTED-ATTACKER-DATA(defused)");
  let visible = "";
  for (const ch of v) {
    const c = ch.charCodeAt(0);
    const control = (c < 0x20 && c !== 0x09 && c !== 0x0a) || c === 0x7f;
    visible += control ? `\\u${c.toString(16).padStart(4, "0")}` : ch;
  }
  return `${UNTRUSTED_OPEN} ${visible} ${UNTRUSTED_CLOSE}`;
}
