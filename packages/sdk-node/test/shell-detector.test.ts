import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { shellDetector } from "../src/detectors/shell.js";
import { lexShell } from "../src/lexers/posix-shell.js";
import { LINEAR_TIME_LIMIT_MS } from "./helpers/timing.js";

const check = (command: string, value: string) =>
  shellDetector.check({ kind: "shell", command }, [{ source: "body", path: "name", value }]);

function show(text: string): string[] {
  return lexShell(text)
    .filter((t) => t.type !== "whitespace")
    .map((t) => `${t.type}:${text.slice(t.start, t.end)}`);
}

describe("POSIX shell lexer", () => {
  it.each<[string, string[]]>([
    ["convert img.png out.jpg", ["word:convert", "word:img.png", "word:out.jpg"]],
    [
      "a; b && c || d | e & f",
      [
        "word:a",
        "operator:;",
        "word:b",
        "operator:&&",
        "word:c",
        "operator:||",
        "word:d",
        "operator:|",
        "word:e",
        "operator:&",
        "word:f",
      ],
    ],
    [
      "echo 'a b' \"c $(id) d\" e",
      ["word:echo", "single_quoted:'a b'", 'double_quoted:"c $(id) d"', "word:e"],
    ],
    [
      "x $(echo $(id)) `uname` ${HOME} $USER $1 $?",
      [
        "word:x",
        "substitution:$(echo $(id))",
        "substitution:`uname`",
        "substitution:${HOME}",
        "substitution:$USER",
        "substitution:$1",
        "substitution:$?",
      ],
    ],
    ["ls # comment\nnext", ["word:ls", "comment:# comment", "operator:\n", "word:next"]],
    ["a#b > out 2>&1", ["word:a#b", "operator:>", "word:out", "word:2", "operator:>&", "word:1"]],
    ["echo a\\;b \\'x", ["word:echo", "word:a\\;b", "word:\\'x"]],
    ["echo $'a\\'b' $ x", ["word:echo", "single_quoted:$'a\\'b'", "word:$", "word:x"]],
    ["'unterminated", ["single_quoted:'unterminated"]],
    ["a'b'c", ["word:a", "single_quoted:'b'", "word:c"]],
  ])("%s", (text, expected) => {
    expect(show(text)).toEqual(expected);
  });

  it("is total and linear", () => {
    const parts = fc.constantFrom(
      "'",
      '"',
      "`",
      "$(",
      "${",
      ")",
      "}",
      "\\",
      "#",
      ";",
      "&&",
      " ",
      "\n",
      "a",
      "$x",
      "$'",
    );
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ unit: "binary" }),
          fc.array(parts, { maxLength: 60 }).map((p) => p.join("")),
        ),
        (text) => {
          let pos = 0;
          for (const t of lexShell(text)) {
            expect(t.start).toBe(pos);
            expect(t.end).toBeGreaterThan(t.start);
            pos = t.end;
          }
          expect(pos).toBe(text.length);
        },
      ),
      { numRuns: 3000 },
    );
    for (const s of [
      "$(".repeat(32768),
      '"'.repeat(65536),
      "`\\".repeat(32768),
      "${".repeat(32768),
      "'a".repeat(32768),
      "a ".repeat(32768),
    ]) {
      let best = Number.POSITIVE_INFINITY;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        lexShell(s);
        best = Math.min(best, performance.now() - t0);
      }
      expect(best).toBeLessThan(LINEAR_TIME_LIMIT_MS);
    }
  });
});

describe("shell detector: docs/05 vectors", () => {
  it.each<[string, string, false | string]>([
    ["convert img.png out.jpg", "img.png", false],
    ["convert img.png; rm -rf / out.jpg", "img.png; rm -rf /", "SHELL_METACHAR"],
    ["ping -c 1 '8.8.8.8'", "8.8.8.8", false],
    ["ping -c 1 $(whoami)", "$(whoami)", "SHELL_SUBSTITUTION"],
    ['git log "--author=$(id)"', "--author=$(id)", "SHELL_SUBSTITUTION"],
    ["ls 'a'\\''b'", "a'b", false],
    [
      "tar -czf out.tgz --checkpoint-action=exec=sh",
      "--checkpoint-action=exec=sh",
      "ARG_INJECTION",
    ],
    [
      "file --brief readme.txt; echo pwned-$((6*7))",
      "readme.txt; echo pwned-$((6*7))",
      "SHELL_METACHAR",
    ],
    ["convert 'my photo.png' out.jpg", "my photo.png", false],
    ["convert 'x' ; id ; '' out.jpg", "x' ; id ; '", "SHELL_METACHAR"],
    ['echo "hello world"', "hello world", false],
    ['echo "a`id`"', "a`id`", "SHELL_SUBSTITUTION"],
    ['echo "x" && id && echo ""', 'x" && id && echo "', "SHELL_METACHAR"],
    ["cat file*", "file*", "SHELL_METACHAR"],
    ["cat a|b", "a|b", "SHELL_METACHAR"],
  ])("%s  ←  %s", (command, value, expected) => {
    const r = check(command, value);
    if (expected === false) expect(r).toBeNull();
    else expect(r?.reason).toBe(expected);
  });

  it("marks argument injection as medium confidence", () => {
    expect(
      check("tar -czf out.tgz --checkpoint-action=exec=sh", "--checkpoint-action=exec=sh")
        ?.confidence,
    ).toBe("medium");
  });

  it("never flags single-quoted escaped input (property)", () => {
    const quote = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (v) => {
        const prefix = "convert ";
        const q = quote(v);
        const cmd = `${prefix}${q} out.png`;
        // precondition: no coincidental occurrence outside the quoted argument
        let i = cmd.indexOf(v);
        while (i !== -1) {
          fc.pre(i > prefix.length && i + v.length < prefix.length + q.length - 1);
          i = cmd.indexOf(v, i + 1);
        }
        expect(check(cmd, v)).toBeNull();
      }),
      { numRuns: 3000 },
    );
  });
});
