import { lexSql, type SqlDialect, type SqlToken } from "./sql-lexer.js";

/**
 * PostgreSQL dialect: `'…'` with `''` escapes (standard_conforming_strings on), `E'…'` with
 * backslash escapes, `$tag$…$tag$` strings, `"identifiers"`, `--` and nested `/* *\/`
 * comments, `$1` placeholders, `::` casts.
 */
export const POSTGRES: SqlDialect = {
  backslashEscapes: false,
  doubleQuoteIsString: false,
  backtickIdentifiers: false,
  hashComments: false,
  dashDashNeedsSpace: false,
  nestedBlockComments: true,
  executableComments: false,
  dollarQuoting: true,
  eStrings: true,
  questionPlaceholder: false,
};

/** Tokenizes a PostgreSQL statement. Never throws. */
export function lexPostgres(text: string): SqlToken[] {
  return lexSql(text, POSTGRES);
}
