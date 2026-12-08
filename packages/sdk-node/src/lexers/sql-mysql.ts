import { lexSql, type SqlDialect, type SqlToken } from "./sql-lexer.js";

/**
 * MySQL dialect: `'…'` and `"…"` strings with backslash escapes and doubled quotes,
 * `` `identifiers` ``, `#`, `-- ` and `/* *\/` comments, `/*! … *\/` executable comments
 * lexed as code, `?` placeholders.
 */
export const MYSQL: SqlDialect = {
  backslashEscapes: true,
  doubleQuoteIsString: true,
  backtickIdentifiers: true,
  hashComments: true,
  dashDashNeedsSpace: true,
  nestedBlockComments: false,
  executableComments: true,
  dollarQuoting: false,
  eStrings: false,
  questionPlaceholder: true,
};

/** Tokenizes a MySQL statement. Never throws. */
export function lexMysql(text: string): SqlToken[] {
  return lexSql(text, MYSQL);
}
