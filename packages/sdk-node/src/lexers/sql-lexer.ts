/**
 * Shared SQL lexer core (docs/05 §Lexers). Produces tokens with `[start, end)` spans that
 * exactly cover the input. Never throws; unknown bytes become `unknown` tokens. Every
 * branch advances past each character a bounded number of times, so lexing is linear.
 */

export type SqlTokenType =
  | "keyword_or_identifier"
  | "quoted_identifier"
  | "string"
  | "number"
  | "operator"
  | "punctuation"
  | "comment"
  | "placeholder"
  | "whitespace"
  | "unknown";

/** Token type names, indexed by the packed type code. */
export const SQL_TOKEN_TYPES: readonly SqlTokenType[] = [
  "keyword_or_identifier",
  "quoted_identifier",
  "string",
  "number",
  "operator",
  "punctuation",
  "comment",
  "placeholder",
  "whitespace",
  "unknown",
];
const CODE: Record<SqlTokenType, number> = Object.fromEntries(
  SQL_TOKEN_TYPES.map((t, i) => [t, i]),
) as Record<SqlTokenType, number>;

/** One token, for tests and debugging. The hot path uses {@link SqlTokens}. */
export interface SqlToken {
  type: SqlTokenType;
  start: number;
  end: number;
}

/**
 * Packed tokens (struct of arrays): no per-token allocation, which keeps adversarial
 * inputs with one token per character fast.
 */
export interface SqlTokens {
  count: number;
  type: Uint8Array;
  start: Uint32Array;
  end: Uint32Array;
}

/** Token type of packed token `i`. */
export function tokenType(t: SqlTokens, i: number): SqlTokenType {
  return SQL_TOKEN_TYPES[t.type[i] as number] as SqlTokenType;
}

/** Unpacks tokens into objects (tests, debugging). */
export function toTokenList(t: SqlTokens): SqlToken[] {
  const out: SqlToken[] = [];
  for (let i = 0; i < t.count; i++) {
    out.push({ type: tokenType(t, i), start: t.start[i] as number, end: t.end[i] as number });
  }
  return out;
}

/** Dialect switches; see sql-postgres.ts and sql-mysql.ts. */
export interface SqlDialect {
  /** `'…'` strings honor backslash escapes (MySQL default sql_mode). */
  backslashEscapes: boolean;
  /** `"…"` is a string (MySQL) instead of a quoted identifier (Postgres). */
  doubleQuoteIsString: boolean;
  /** `` `…` `` quoted identifiers (MySQL). */
  backtickIdentifiers: boolean;
  /** `#` starts a line comment (MySQL); otherwise it is an operator character. */
  hashComments: boolean;
  /** `--` only starts a comment when followed by whitespace/control or end (MySQL). */
  dashDashNeedsSpace: boolean;
  /** Block comments nest (Postgres). */
  nestedBlockComments: boolean;
  /** `/*! … *\/` is executable code, not a comment (MySQL). */
  executableComments: boolean;
  /** `$tag$…$tag$` strings and `$1` placeholders (Postgres). */
  dollarQuoting: boolean;
  /** `E'…'` strings with backslash escapes (Postgres). */
  eStrings: boolean;
  /** `?` is a placeholder (MySQL); otherwise an operator character. */
  questionPlaceholder: boolean;
}

/** Character classes for ASCII, indexed by char code (faster than Set lookups). */
const OPERATOR = 1;
const PUNCTUATION = 2;
const CLASS = new Uint8Array(128);
for (const ch of "+-*/<>=~!@#%^&|`?") CLASS[ch.charCodeAt(0)] = OPERATOR;
for (const ch of "(),;[].:{}") CLASS[ch.charCodeAt(0)] = PUNCTUATION;

function charClass(c: number): number {
  return c < 128 ? (CLASS[c] as number) : 0;
}

function isWhitespace(c: number): boolean {
  return c === 32 || (c >= 9 && c <= 13);
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isIdentStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c >= 128;
}

function isIdentPart(c: number): boolean {
  return isIdentStart(c) || isDigit(c) || c === 36; // $ allowed after the first char
}

/** End index (exclusive) of a quoted run starting at `i` (the opening quote). */
function scanQuoted(text: string, i: number, quote: number, backslash: boolean): number {
  const n = text.length;
  let j = i + 1;
  while (j < n) {
    const c = text.charCodeAt(j);
    if (backslash && c === 92) {
      j += 2;
      continue;
    }
    if (c === quote) {
      if (text.charCodeAt(j + 1) === quote) {
        j += 2; // doubled quote escape
        continue;
      }
      return j + 1;
    }
    j++;
  }
  return n; // unterminated: runs to the end
}

function scanBlockComment(text: string, i: number, nested: boolean): number {
  const n = text.length;
  let depth = 1;
  let j = i + 2;
  while (j < n) {
    const c = text.charCodeAt(j);
    if (c === 42 && text.charCodeAt(j + 1) === 47) {
      depth--;
      j += 2;
      if (depth === 0 || !nested) return j;
      continue;
    }
    if (nested && c === 47 && text.charCodeAt(j + 1) === 42) {
      depth++;
      j += 2;
      continue;
    }
    j++;
  }
  return n;
}

function scanNumber(text: string, i: number): number {
  const n = text.length;
  let j = i;
  if (text.charCodeAt(j) === 48 && (text[j + 1] === "x" || text[j + 1] === "X")) {
    j += 2;
    while (j < n && /[0-9a-fA-F]/.test(text.charAt(j))) j++;
    return j;
  }
  while (j < n && isDigit(text.charCodeAt(j))) j++;
  if (text.charCodeAt(j) === 46) {
    j++;
    while (j < n && isDigit(text.charCodeAt(j))) j++;
  }
  const e = text.charAt(j);
  if (e === "e" || e === "E") {
    let k = j + 1;
    const sign = text.charAt(k);
    if (sign === "+" || sign === "-") k++;
    if (isDigit(text.charCodeAt(k))) {
      j = k;
      while (j < n && isDigit(text.charCodeAt(j))) j++;
    }
  }
  return j;
}

/** Tokenizes `text` with the given dialect. Total and linear-time. */
export function lexSql(text: string, d: SqlDialect): SqlTokens {
  const n = text.length;
  const tokens: SqlTokens = {
    count: 0,
    type: new Uint8Array(n),
    start: new Uint32Array(n),
    end: new Uint32Array(n),
  };
  let i = 0;
  let execDepth = 0; // inside MySQL /*! … */ executable comments
  const push = (type: SqlTokenType, end: number): void => {
    const k = tokens.count++;
    tokens.type[k] = CODE[type];
    tokens.start[k] = i;
    tokens.end[k] = end;
    i = end;
  };

  while (i < n) {
    const c = text.charCodeAt(i);
    const next = text.charCodeAt(i + 1);

    if (isWhitespace(c)) {
      let j = i + 1;
      while (j < n && isWhitespace(text.charCodeAt(j))) j++;
      push("whitespace", j);
      continue;
    }
    // comments
    if (c === 45 && next === 45) {
      const after = text.charCodeAt(i + 2);
      if (!d.dashDashNeedsSpace || i + 2 >= n || after <= 32) {
        const nl = text.indexOf("\n", i);
        push("comment", nl === -1 ? n : nl);
        continue;
      }
    }
    if (c === 35 && d.hashComments) {
      const nl = text.indexOf("\n", i);
      push("comment", nl === -1 ? n : nl);
      continue;
    }
    if (c === 47 && next === 42) {
      if (d.executableComments && text.charCodeAt(i + 2) === 33) {
        let j = i + 3;
        while (j < n && isDigit(text.charCodeAt(j))) j++; // optional version number
        execDepth++;
        push("punctuation", j);
        continue;
      }
      push("comment", scanBlockComment(text, i, d.nestedBlockComments));
      continue;
    }
    if (execDepth > 0 && c === 42 && next === 47) {
      execDepth--;
      push("punctuation", i + 2);
      continue;
    }
    // strings and quoted identifiers
    if (c === 39) {
      push("string", scanQuoted(text, i, 39, d.backslashEscapes));
      continue;
    }
    if (d.eStrings && (c === 69 || c === 101) && next === 39) {
      push("string", scanQuoted(text, i + 1, 39, true));
      continue;
    }
    if (c === 34) {
      push(
        d.doubleQuoteIsString ? "string" : "quoted_identifier",
        scanQuoted(text, i, 34, d.doubleQuoteIsString && d.backslashEscapes),
      );
      continue;
    }
    if (c === 96 && d.backtickIdentifiers) {
      push("quoted_identifier", scanQuoted(text, i, 96, false));
      continue;
    }
    // Postgres $1 placeholders and $tag$ dollar quotes
    if (c === 36 && d.dollarQuoting) {
      if (isDigit(next)) {
        let j = i + 1;
        while (j < n && isDigit(text.charCodeAt(j))) j++;
        push("placeholder", j);
        continue;
      }
      let j = i + 1;
      if (j < n && isIdentStart(text.charCodeAt(j))) {
        while (j < n && isIdentPart(text.charCodeAt(j)) && text.charCodeAt(j) !== 36) j++;
      }
      if (text.charCodeAt(j) === 36) {
        const tag = text.slice(i, j + 1);
        const close = text.indexOf(tag, j + 1);
        push("string", close === -1 ? n : close + tag.length);
        continue;
      }
    }
    if (c === 63 && d.questionPlaceholder) {
      push("placeholder", i + 1);
      continue;
    }
    if (isDigit(c) || (c === 46 && isDigit(next))) {
      push("number", scanNumber(text, i));
      continue;
    }
    if (isIdentStart(c)) {
      let j = i + 1;
      while (j < n && isIdentPart(text.charCodeAt(j))) j++;
      push("keyword_or_identifier", j);
      continue;
    }
    if (c === 58 && next === 58) {
      push("operator", i + 2); // Postgres cast
      continue;
    }
    const cls = charClass(c);
    if (cls === PUNCTUATION) {
      push("punctuation", i + 1);
      continue;
    }
    if (cls === OPERATOR && !(c === 35 && d.hashComments)) {
      let j = i + 1;
      while (j < n) {
        const o = text.charCodeAt(j);
        if (charClass(o) !== OPERATOR) break;
        const o2 = text.charCodeAt(j + 1);
        // never swallow a comment start, placeholder or executable-comment end
        if (
          o === 45 &&
          o2 === 45 &&
          (!d.dashDashNeedsSpace || j + 2 >= n || text.charCodeAt(j + 2) <= 32)
        )
          break;
        if (o === 47 && o2 === 42) break;
        if (o === 35 && d.hashComments) break;
        if (o === 63 && d.questionPlaceholder) break;
        if (o === 42 && o2 === 47 && execDepth > 0) break;
        j++;
      }
      push("operator", j);
      continue;
    }
    push("unknown", i + 1);
  }
  return tokens;
}
