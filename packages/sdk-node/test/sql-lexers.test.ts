import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type SqlToken, toTokenList } from "../src/lexers/sql-lexer.js";
import { lexMysql } from "../src/lexers/sql-mysql.js";
import { lexPostgres } from "../src/lexers/sql-postgres.js";
import { LINEAR_TIME_LIMIT_MS } from "./helpers/timing.js";

type Lexer = (s: string) => SqlToken[];
const pgList: Lexer = (s) => toTokenList(lexPostgres(s));
const myList: Lexer = (s) => toTokenList(lexMysql(s));

/** Non-whitespace tokens as `type:text` for compact assertions. */
function show(lex: Lexer, text: string): string[] {
  return lex(text)
    .filter((t) => t.type !== "whitespace")
    .map((t) => `${t.type}:${text.slice(t.start, t.end)}`);
}

describe("postgres lexer", () => {
  it.each<[string, string[]]>([
    [
      "SELECT * FROM users",
      [
        "keyword_or_identifier:SELECT",
        "operator:*",
        "keyword_or_identifier:FROM",
        "keyword_or_identifier:users",
      ],
    ],
    ["name = 'O''Brien'", ["keyword_or_identifier:name", "operator:=", "string:'O''Brien'"]],
    [
      "a = 'x\\' OR 1=1",
      [
        "keyword_or_identifier:a",
        "operator:=",
        "string:'x\\'",
        "keyword_or_identifier:OR",
        "number:1",
        "operator:=",
        "number:1",
      ],
    ],
    ["E'it\\'s' || e'x'", ["string:E'it\\'s'", "operator:||", "string:e'x'"]],
    ["$$hi$$ $tag$a $$ b$tag$", ["string:$$hi$$", "string:$tag$a $$ b$tag$"]],
    ['"Weird ""id"""', ['quoted_identifier:"Weird ""id"""']],
    ["a -- note\nb", ["keyword_or_identifier:a", "comment:-- note", "keyword_or_identifier:b"]],
    [
      "/* a /* nested */ still */ x",
      ["comment:/* a /* nested */ still */", "keyword_or_identifier:x"],
    ],
    [
      "id = $1 AND x::int",
      [
        "keyword_or_identifier:id",
        "operator:=",
        "placeholder:$1",
        "keyword_or_identifier:AND",
        "keyword_or_identifier:x",
        "operator:::",
        "keyword_or_identifier:int",
      ],
    ],
    ["1.5e10 .5 42", ["number:1.5e10", "number:.5", "number:42"]],
    [
      "(a, b);",
      [
        "punctuation:(",
        "keyword_or_identifier:a",
        "punctuation:,",
        "keyword_or_identifier:b",
        "punctuation:)",
        "punctuation:;",
      ],
    ],
    ["'unterminated", ["string:'unterminated"]],
    ["a#b", ["keyword_or_identifier:a", "operator:#", "keyword_or_identifier:b"]],
    ["x<>-1", ["keyword_or_identifier:x", "operator:<>-", "number:1"]],
    ["a--b", ["keyword_or_identifier:a", "comment:--b"]],
    ["\u0000ÿ\ud800", ["unknown:\u0000", "keyword_or_identifier:ÿ\ud800"]],
  ])("%s", (text, expected) => {
    expect(show(pgList, text)).toEqual(expected);
  });
});

describe("mysql lexer", () => {
  it.each<[string, string[]]>([
    [
      'name = \'it\\\'s\' OR "x""y"',
      [
        "keyword_or_identifier:name",
        "operator:=",
        "string:'it\\'s'",
        "keyword_or_identifier:OR",
        'string:"x""y"',
      ],
    ],
    ["`tbl` # c\nx", ["quoted_identifier:`tbl`", "comment:# c", "keyword_or_identifier:x"]],
    ["a -- c\nb", ["keyword_or_identifier:a", "comment:-- c", "keyword_or_identifier:b"]],
    ["a--1", ["keyword_or_identifier:a", "operator:--", "number:1"]],
    [
      "SELECT 1 /*! UNION SELECT pw */",
      [
        "keyword_or_identifier:SELECT",
        "number:1",
        "punctuation:/*!",
        "keyword_or_identifier:UNION",
        "keyword_or_identifier:SELECT",
        "keyword_or_identifier:pw",
        "punctuation:*/",
      ],
    ],
    [
      "/*!50000 SELECT*/",
      ["punctuation:/*!50000", "keyword_or_identifier:SELECT", "punctuation:*/"],
    ],
    ["/* plain */ x", ["comment:/* plain */", "keyword_or_identifier:x"]],
    [
      "id = ? AND 0x1F",
      [
        "keyword_or_identifier:id",
        "operator:=",
        "placeholder:?",
        "keyword_or_identifier:AND",
        "number:0x1F",
      ],
    ],
    ["$1", ["unknown:$", "number:1"]],
  ])("%s", (text, expected) => {
    expect(show(myList, text)).toEqual(expected);
  });
});

const sqlish = fc
  .array(
    fc.oneof(
      fc.constantFrom(
        "'",
        '"',
        "`",
        "$",
        "$$",
        "$a$",
        "--",
        "#",
        "/*",
        "*/",
        "/*!",
        "\\",
        "E'",
        "?",
        "::",
        " ",
        "\n",
        "1",
        ".5",
        "x",
        ";",
      ),
      fc.string({ maxLength: 4 }),
    ),
    { maxLength: 80 },
  )
  .map((p) => p.join(""));

describe.each<[string, Lexer]>([
  ["postgres", pgList],
  ["mysql", myList],
])("%s lexer properties", (_name, lex) => {
  it("is total: never throws and spans exactly cover the input", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary" }), sqlish), (text) => {
        const tokens = lex(text);
        let pos = 0;
        for (const t of tokens) {
          expect(t.start).toBe(pos);
          expect(t.end).toBeGreaterThan(t.start);
          pos = t.end;
        }
        expect(pos).toBe(text.length);
      }),
      { numRuns: 3000 },
    );
  });

  it("lexes 64 KB of random or adversarial input in < 20 ms", () => {
    const rnd =
      fc.sample(fc.string({ unit: "binary", minLength: 65536, maxLength: 65536 }), 1)[0] ?? "";
    const inputs = [
      rnd,
      "$a".repeat(32768),
      "/*".repeat(32768),
      "'".repeat(65536),
      "\\'".repeat(32768),
      "--".repeat(32768),
      "/*!".repeat(21845),
      "1e".repeat(32768),
      "$a$x".repeat(16384),
      "-1".repeat(32768),
      " a".repeat(32768),
    ];
    const raw = lex === pgList ? lexPostgres : lexMysql;
    raw(rnd); // warm up
    for (const s of inputs) {
      // best of 3 runs: measures the algorithm, not scheduler noise from parallel tests
      let best = Number.POSITIVE_INFINITY;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        raw(s);
        best = Math.min(best, performance.now() - t0);
      }
      expect(best).toBeLessThan(LINEAR_TIME_LIMIT_MS);
    }
  });
});
