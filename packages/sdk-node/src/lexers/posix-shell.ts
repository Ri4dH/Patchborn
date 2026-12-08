/**
 * POSIX shell lexer (docs/05 §Shell injection). Tokens carry `[start, end)` spans that
 * exactly cover the input. Quoted strings keep their quotes. Never throws; linear time
 * (every scan moves forward, nesting is tracked with counters).
 */

export type ShellTokenType =
  | "word" // unquoted word characters (backslash escapes included)
  | "single_quoted" // '…' (also $'…')
  | "double_quoted" // "…" (substitutions inside stay part of this token)
  | "substitution" // $(…), `…`, ${…}, $VAR, $1, $?
  | "operator" // ; | & && || > >> < << ( ) newline
  | "comment" // # at word start, to end of line
  | "whitespace";

export interface ShellToken {
  type: ShellTokenType;
  start: number;
  end: number;
}

const OPERATOR_CHARS = new Set([";", "|", "&", ">", "<", "(", ")", "\n"]);
const SPECIAL_PARAMS = new Set(["?", "$", "!", "#", "@", "*", "-", "0"]);

function isWordBreak(ch: string): boolean {
  return (
    ch === " " ||
    ch === "\t" ||
    OPERATOR_CHARS.has(ch) ||
    ch === "'" ||
    ch === '"' ||
    ch === "`" ||
    ch === "$"
  );
}

/** End (exclusive) of a `'…'` run starting at the quote. */
function scanSingle(text: string, i: number): number {
  const close = text.indexOf("'", i + 1);
  return close === -1 ? text.length : close + 1;
}

/** End of a backtick substitution starting at the backtick (backslash escapes honored). */
function scanBacktick(text: string, i: number): number {
  let j = i + 1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\\") j += 2;
    else if (ch === "`") return j + 1;
    else j++;
  }
  return text.length;
}

/**
 * End of a bracketed construct (`$(…)` or `${…}`) starting at `i` (the `$`). Quotes inside
 * are skipped; nesting of the same bracket kind is counted.
 */
function scanBracketed(text: string, i: number, open: string, close: string): number {
  let depth = 1;
  let j = i + 2;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === "'") {
      j = scanSingle(text, j);
      continue;
    }
    if (ch === "`") {
      j = scanBacktick(text, j);
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close && --depth === 0) return j + 1;
    j++;
  }
  return text.length;
}

/** End of a `"…"` run starting at the quote; `$(…)` and backticks inside are skipped whole. */
function scanDouble(text: string, i: number): number {
  let j = i + 1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === '"') return j + 1;
    if (ch === "`") {
      j = scanBacktick(text, j);
      continue;
    }
    if (ch === "$" && text[j + 1] === "(") {
      j = scanBracketed(text, j, "(", ")");
      continue;
    }
    j++;
  }
  return text.length;
}

/** End of a `$…` substitution starting at `$`, or -1 when `$` is literal. */
function scanDollar(text: string, i: number): number {
  const next = text[i + 1];
  if (next === "(") return scanBracketed(text, i, "(", ")");
  if (next === "{") return scanBracketed(text, i, "{", "}");
  if (next !== undefined && /[A-Za-z_]/.test(next)) {
    let j = i + 2;
    while (j < text.length && /[A-Za-z0-9_]/.test(text[j] as string)) j++;
    return j;
  }
  if (next !== undefined && (/[0-9]/.test(next) || SPECIAL_PARAMS.has(next))) return i + 2;
  return -1;
}

/** Tokenizes a shell command line. Total and linear-time. */
export function lexShell(text: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  const n = text.length;
  let i = 0;
  let atWordStart = true;
  const push = (type: ShellTokenType, end: number): void => {
    tokens.push({ type, start: i, end: Math.min(end, n) });
    i = Math.min(end, n);
  };

  while (i < n) {
    const ch = text[i] as string;
    if (ch === " " || ch === "\t") {
      let j = i + 1;
      while (j < n && (text[j] === " " || text[j] === "\t")) j++;
      push("whitespace", j);
      atWordStart = true;
      continue;
    }
    if (OPERATOR_CHARS.has(ch)) {
      const two = text.slice(i, i + 2);
      const len =
        two === "&&" || two === "||" || two === ">>" || two === "<<" || two === ">&" || two === "<&"
          ? 2
          : 1;
      push("operator", i + len);
      atWordStart = true;
      continue;
    }
    if (ch === "#" && atWordStart) {
      const nl = text.indexOf("\n", i);
      push("comment", nl === -1 ? n : nl);
      continue;
    }
    atWordStart = false;
    if (ch === "'") {
      push("single_quoted", scanSingle(text, i));
      continue;
    }
    if (ch === '"') {
      push("double_quoted", scanDouble(text, i));
      continue;
    }
    if (ch === "`") {
      push("substitution", scanBacktick(text, i));
      continue;
    }
    if (ch === "$") {
      if (text[i + 1] === "'") {
        // ANSI-C quoting: backslash escapes inside
        let j = i + 2;
        while (j < n && text[j] !== "'") j += text[j] === "\\" ? 2 : 1;
        push("single_quoted", j + 1);
        continue;
      }
      if (text[i + 1] === '"') {
        push("double_quoted", scanDouble(text, i + 1));
        continue;
      }
      const end = scanDollar(text, i);
      if (end !== -1) {
        push("substitution", end);
        continue;
      }
    }
    // unquoted word characters, backslash escapes the next character
    let j = i;
    while (j < n) {
      const c = text[j] as string;
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (j > i && isWordBreak(c)) break;
      if (j === i && c !== "$" && isWordBreak(c)) break;
      j++;
    }
    push("word", Math.max(j, i + 1));
  }
  return tokens;
}
