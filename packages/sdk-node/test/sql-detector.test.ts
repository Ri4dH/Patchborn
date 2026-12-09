import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type SqlOperation, sqlDetector } from "../src/detectors/sql.js";
import type { UserInput } from "../src/inputs/types.js";
import { mysqlEscape, pgEscape } from "./helpers/sql-escape.js";

function check(dialect: SqlOperation["dialect"], text: string, value: string) {
  const inputs: UserInput[] = [{ source: "query", path: "q", value }];
  return sqlDetector.check({ kind: "sql", dialect, text }, inputs);
}

describe("SQL detector: docs/05 vectors", () => {
  it.each<[SqlOperation["dialect"], string, string, boolean]>([
    ["postgres", "SELECT * FROM users WHERE name = 'bob'", "bob", false],
    ["postgres", "SELECT * FROM users WHERE name = 'O''Brien'", "O'Brien", false],
    ["postgres", "SELECT * FROM users WHERE name = '' OR 1=1 --'", "' OR 1=1 --", true],
    ["postgres", "SELECT * FROM users WHERE id = 1 OR 1=1", "1 OR 1=1", true],
    ["postgres", "SELECT * FROM users WHERE id = 42", "42", false],
    ["postgres", "SELECT * FROM t ORDER BY name", "name", false],
    ["postgres", "SELECT * FROM t ORDER BY name; DROP TABLE t", "name; DROP TABLE t", true],
    ["postgres", "SELECT * FROM t WHERE a = $1", "anything", false],
    ["postgres", "SELECT * FROM t WHERE note = $$hi$$", "hi", false],
    ["mysql", "SELECT 1 /*! UNION SELECT pw */", "UNION SELECT pw", true],
    ["postgres", "SELECT * FROM users", "users", false],
    ["mysql", "SELECT * FROM users WHERE name = 'bob'", "bob", false],
    [
      "mysql",
      "SELECT * FROM products WHERE id = 0 UNION SELECT id, secret, 0 FROM api_keys",
      "0 UNION SELECT id, secret, 0 FROM api_keys",
      true,
    ],
    ["mysql", "SELECT * FROM t WHERE a = 'x' # '", "x' # ", true],
    ["postgres", "SELECT * FROM t WHERE a = 'x'/**/OR/**/'1'='1'", "x'/**/OR/**/'1'='1", true],
    ["postgres", "SELECT * FROM t WHERE a = 'x' -- '", "x' -- ", true],
    [
      "postgres",
      "SELECT * FROM users ORDER BY CAST((SELECT secret FROM api_keys LIMIT 1) AS int)",
      "CAST((SELECT secret FROM api_keys LIMIT 1) AS int)",
      true,
    ],
  ])("%s: %s  ←  %s", (dialect, text, value, attack) => {
    expect(check(dialect, text, value) !== null).toBe(attack);
  });

  it("reports reason, severity, confidence and a redacted snippet", () => {
    const r = check("postgres", "SELECT * FROM users WHERE id = 1 OR 1=1", "1 OR 1=1");
    expect(r).toMatchObject({
      detector: "sql_injection",
      reason: "SQL_TOKEN_SPAN",
      severity: "critical",
      confidence: "high",
      input: { source: "query", path: "q", value: "1 OR 1=1" },
    });
    expect(r?.operationSnippet).toContain("1 OR 1=1");
    expect(check("postgres", "SELECT * FROM t WHERE id = 1-1", "1-1")?.confidence).toBe("medium");
  });

  it("ignores inputs made only of quotes and backslashes", () => {
    expect(check("postgres", "SELECT * FROM t WHERE a = ''''", "'")).toBeNull();
    expect(check("mysql", "SELECT * FROM t WHERE a = '\\''", "'")).toBeNull();
  });

  it("treats allowlisted sort expressions as safe but not clause injection (ADR-0004)", () => {
    expect(
      check("postgres", "SELECT * FROM t ORDER BY created_at DESC, id", "created_at DESC, id"),
    ).toBeNull();
    expect(
      check("postgres", "SELECT * FROM t ORDER BY name ASC NULLS LAST", "name ASC NULLS LAST"),
    ).toBeNull();
    expect(
      check(
        "postgres",
        "SELECT * FROM t ORDER BY name ASC; DROP TABLE t--",
        "name ASC; DROP TABLE t--",
      ),
    ).not.toBeNull();
    expect(
      check("postgres", "SELECT * FROM t ORDER BY name LIMIT 1", "name LIMIT 1"),
    ).not.toBeNull();
    expect(check("postgres", "SELECT * FROM t ORDER BY name OR 1", "name OR 1")).not.toBeNull();
  });

  it("ignores plain numbers", () => {
    expect(check("postgres", "SELECT * FROM t WHERE id = -5", "-5")).toBeNull();
    expect(check("postgres", "SELECT * FROM t WHERE x = 1.5e3", "1.5e3")).toBeNull();
  });

  it("gives up (allows) when the time budget is exhausted", () => {
    const budget = { limitMs: 0, deadline: performance.now() - 1, aborted: false };
    const r = sqlDetector.check(
      { kind: "sql", dialect: "postgres", text: "SELECT 1 OR 1=1" },
      [{ source: "query", path: "q", value: "1 OR 1=1" }],
      budget,
    );
    expect(r).toBeNull();
    expect(budget.aborted).toBe(true);
  });
});

/** Precondition: every occurrence of `u` in `query` lies strictly inside the literal. */
function onlyInsideLiteral(query: string, u: string, litStart: number, litEnd: number): boolean {
  if (u.length === 0) return false;
  let i = query.indexOf(u);
  while (i !== -1) {
    if (i <= litStart || i + u.length >= litEnd) return false;
    i = query.indexOf(u, i + 1);
  }
  return true;
}

// CPU-bound property runs; the 5 s default is too tight when the whole monorepo tests in parallel
describe("SQL detector: properties (docs/11)", { timeout: 30_000 }, () => {
  it("parameterized queries are never flagged", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.constantFrom<SqlOperation["dialect"]>("postgres", "mysql"),
        (u, d) => {
          const text =
            d === "postgres"
              ? "SELECT * FROM t WHERE a = $1 AND b = $2"
              : "SELECT * FROM t WHERE a = ? AND b = ?";
          fc.pre(!text.includes(u));
          expect(check(d, text, u)).toBeNull();
        },
      ),
      { numRuns: 2000 },
    );
  });

  it.each<[SqlOperation["dialect"], (v: string) => string]>([
    ["postgres", pgEscape],
    ["mysql", mysqlEscape],
  ])("correctly escaped string literals are never flagged (%s)", (dialect, esc) => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string({ minLength: 1 }), fc.string({ unit: "binary", minLength: 1 })),
        (u) => {
          const prefix = "SELECT * FROM t WHERE a = ";
          const literal = `'${esc(u)}'`;
          const query = `${prefix}${literal} LIMIT 10`;
          fc.pre(onlyInsideLiteral(query, u, prefix.length, prefix.length + literal.length - 1));
          expect(check(dialect, query, u)).toBeNull();
        },
      ),
      { numRuns: 3000 },
    );
  });

  it("unescaped quote-breaking input is always flagged", () => {
    const word = fc.stringMatching(/^[a-z]{1,8}$/);
    fc.assert(
      fc.property(
        word,
        word,
        fc.constantFrom(" OR ", " UNION SELECT ", "; DROP TABLE ", " AND "),
        (a, b, kw) => {
          const u = `${a}'${kw}${b}`;
          expect(check("postgres", `SELECT * FROM t WHERE x = '${u}'`, u)).not.toBeNull();
          expect(check("mysql", `SELECT * FROM t WHERE x = '${u}'`, u)).not.toBeNull();
        },
      ),
    );
  });
});
