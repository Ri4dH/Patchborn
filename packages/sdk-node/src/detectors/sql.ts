import { redactOperationSnippet } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";
import { LruCache } from "../lexers/cache.js";
import { type SqlToken, type SqlTokens, tokenType } from "../lexers/sql-lexer.js";
import { lexMysql } from "../lexers/sql-mysql.js";
import { lexPostgres } from "../lexers/sql-postgres.js";
import {
  type CheckBudget,
  type DetectionResult,
  type Detector,
  occurrences,
  overBudget,
} from "./types.js";

/** A SQL statement reaching a driver (docs/04 §Sinks). */
export interface SqlOperation {
  kind: "sql";
  dialect: "postgres" | "mysql";
  text: string;
}

const MAX_CACHED_TEXT = 8192;
const caches = {
  postgres: new LruCache<SqlTokens>(500),
  mysql: new LruCache<SqlTokens>(500),
};

function tokenize(op: SqlOperation): SqlTokens {
  const cache = caches[op.dialect];
  const hit = cache.get(op.text);
  if (hit) return hit;
  const tokens = op.dialect === "postgres" ? lexPostgres(op.text) : lexMysql(op.text);
  if (op.text.length <= MAX_CACHED_TEXT) cache.set(op.text, tokens);
  return tokens;
}

/** Non-whitespace tokens overlapping `[s, e)` (tokens are sorted and contiguous). */
function covering(tokens: SqlTokens, s: number, e: number): SqlToken[] {
  let lo = 0;
  let hi = tokens.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((tokens.end[mid] as number) <= s) lo = mid + 1;
    else hi = mid;
  }
  const out: SqlToken[] = [];
  for (let i = lo; i < tokens.count; i++) {
    const start = tokens.start[i] as number;
    if (start >= e) break;
    const type = tokenType(tokens, i);
    if (type !== "whitespace") out.push({ type, start, end: tokens.end[i] as number });
  }
  return out;
}

const BARE_VALUE = /^[\w.$-]+$/;
/** Inputs made only of quotes/backslashes can break a query's syntax but cannot inject. */
const QUOTES_ONLY = /^['"`\\\s]+$/;
/** A plain number (incl. sign/decimal/exponent) cannot change a statement's structure. */
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const SQL_KEYWORDS = new Set([
  "select",
  "union",
  "insert",
  "update",
  "delete",
  "drop",
  "alter",
  "create",
  "truncate",
  "exec",
  "execute",
  "or",
  "and",
  "not",
  "from",
  "where",
  "having",
  "order",
  "group",
  "by",
  "sleep",
  "benchmark",
  "waitfor",
  "delay",
  "pg_sleep",
  "into",
  "outfile",
  "load_file",
  "information_schema",
  "case",
  "when",
  "then",
  "like",
  "limit",
  "offset",
  "cast",
  "convert",
  "char",
  "concat",
  "substring",
  "ascii",
  "null",
  "xor",
  "procedure",
  "declare",
  "shutdown",
  "collate",
  "is",
  "in",
  "exists",
  "if",
  "rand",
  "version",
  "user",
  "database",
]);

/**
 * Noise filter (ADR-0004): identifiers, `ASC`/`DESC`/`NULLS FIRST|LAST`, commas and dots
 * only, e.g. an allowlisted sort `created_at DESC, id`. Cannot add clauses or values.
 */
function isSortExpression(text: string, cover: SqlToken[]): boolean {
  for (const t of cover) {
    const word = text.slice(t.start, t.end);
    if (t.type === "keyword_or_identifier") {
      if (SQL_KEYWORDS.has(word.toLowerCase())) return false;
      continue;
    }
    if (t.type === "quoted_identifier") continue;
    if (t.type === "punctuation" && (word === "," || word === ".")) continue;
    return false;
  }
  return true;
}

type Verdict = "safe" | "detect" | "ignore";

function classify(text: string, cover: SqlToken[], s: number, e: number, value: string): Verdict {
  if (cover.length === 0) return "ignore";
  if (cover.length > 1) {
    const first = cover[0] as SqlToken;
    const last = cover[cover.length - 1] as SqlToken;
    const whole = s === first.start && e === last.end;
    return whole && isSortExpression(text, cover) ? "safe" : "detect";
  }
  const t = cover[0] as SqlToken;
  if (t.type === "comment") return "detect";
  if (t.type === "string" || t.type === "quoted_identifier") {
    // strictly inside the literal: the input did not touch the quotes
    return s > t.start && e < t.end ? "safe" : "detect";
  }
  if ((t.type === "number" || t.type === "keyword_or_identifier") && s === t.start && e === t.end) {
    return BARE_VALUE.test(value) ? "safe" : "ignore";
  }
  return "ignore"; // part of one operator/identifier/placeholder token: harmless
}

function confidence(text: string, cover: SqlToken[], value: string): "high" | "medium" {
  if (/['"`;#]|--|\/\*/.test(value)) return "high";
  for (const t of cover) {
    if (t.type === "comment") return "high";
    if (
      t.type === "keyword_or_identifier" &&
      SQL_KEYWORDS.has(text.slice(t.start, t.end).toLowerCase())
    ) {
      return "high";
    }
  }
  return "medium";
}

function snippet(text: string, s: number, e: number): string {
  return redactOperationSnippet(text.slice(Math.max(0, s - 80), Math.min(text.length, e + 80)));
}

/**
 * SQL injection detector (docs/05 §SQL injection): user input that appears verbatim in the
 * statement and spans more than one token, touches a string boundary or a comment.
 */
export const sqlDetector: Detector<SqlOperation> = {
  id: "sql_injection",
  check(
    op: SqlOperation,
    inputs: readonly UserInput[],
    budget?: CheckBudget,
  ): DetectionResult | null {
    const text = op.text;
    let tokens: SqlTokens | null = null;
    for (const input of inputs) {
      const value = input.value;
      if (value.length === 0 || !text.includes(value)) continue; // fast filter
      if (QUOTES_ONLY.test(value) || NUMERIC.test(value)) continue;
      if (overBudget(budget)) return null;
      tokens ??= tokenize(op);
      for (const s of occurrences(text, value)) {
        const e = s + value.length;
        const cover = covering(tokens, s, e);
        if (classify(text, cover, s, e, value) !== "detect") continue;
        return {
          detector: "sql_injection",
          reason: "SQL_TOKEN_SPAN",
          severity: "critical",
          confidence: confidence(text, cover, value),
          input,
          operationSnippet: snippet(text, s, e),
        };
      }
    }
    return null;
  },
};
