import { describe, expect, it } from "vitest";
import { shellDetector } from "../src/detectors/shell.js";
import { readCorpora } from "./helpers/corpora.js";

const detect = (command: string, value: string) =>
  shellDetector.check({ kind: "shell", command }, [{ source: "body", path: "name", value }]) !==
  null;

const attack = readCorpora("shell/attack");
const benign = readCorpora("shell/benign").flatMap((f) => f.lines);

describe("shell attack corpus: 100% recall", () => {
  it("has at least 30 attack payloads", () => {
    expect(attack.reduce((n, f) => n + f.lines.length, 0)).toBeGreaterThanOrEqual(30);
  });

  it.each(attack.map((f) => [f.name, f] as const))("%s", (_n, file) => {
    const template = file.header.template as string;
    const missed = file.lines.filter((p) => !detect(template.replace("{{payload}}", p), p));
    expect(missed).toEqual([]);
  });
});

const singleQuote = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;
const doubleQuote = (v: string) => `"${v.replace(/["$`\\]/g, (c) => `\\${c}`)}"`;
const SAFE_UNQUOTED = /^[\w.,:@%+=/-]+$/;

describe("shell benign corpus: 0 false positives", () => {
  it("has at least 100 benign inputs", () => {
    expect(benign.length).toBeGreaterThanOrEqual(100);
  });

  it("never flags benign inputs passed safely", () => {
    const flagged: string[] = [];
    for (const v of benign) {
      const cmds = [`convert ${singleQuote(v)} out.png`, `file --brief ${doubleQuote(v)}`];
      if (SAFE_UNQUOTED.test(v) && !v.startsWith("-")) cmds.push(`ping -c 1 ${v}`);
      for (const c of cmds) if (detect(c, v)) flagged.push(`${v} → ${c}`);
    }
    expect(flagged).toEqual([]);
  });
});
