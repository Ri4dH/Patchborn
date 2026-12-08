import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pathDetector } from "../src/detectors/path.js";
import { readCorpora } from "./helpers/corpora.js";

const detect = (path: string, value: string) =>
  pathDetector.check({ kind: "path", paths: [path], op: "readFile" }, [
    { source: "query", path: "name", value },
  ]) !== null;

const [attack] = readCorpora("path/attack");
const [benign] = readCorpora("path/benign");
const decode = (s: string) => s.replace(/%00/g, "\u0000");

describe("path corpora", () => {
  it("has ≥ 30 attack and ≥ 100 benign entries", () => {
    expect(attack?.lines.length).toBeGreaterThanOrEqual(30);
    expect(benign?.lines.length).toBeGreaterThanOrEqual(100);
  });

  it("detects every attack built by concatenation, path.join or path.resolve", () => {
    const base = attack?.header.base as string;
    const missed: string[] = [];
    for (const raw of attack?.lines ?? []) {
      const p = decode(raw);
      const winAbsolute = /^[A-Za-z]:\\/.test(p);
      // a bare ".." chain leaves nothing to match once path.join normalized it (ADR-0008)
      const onlyDots = /^(?:\.\.[\\/]?)+$/.test(p);
      const ops = winAbsolute
        ? [p] // the Windows path as fs receives it on Windows
        : p.startsWith("/")
          ? [p, resolve(base, p)]
          : onlyDots
            ? [`${base}/${p}`]
            : [`${base}/${p}`, join(base, p)];
      for (const op of ops) if (!detect(op, p)) missed.push(`${JSON.stringify(p)} → ${op}`);
    }
    expect(missed).toEqual([]);
  });

  it("never flags benign names joined under the base", () => {
    const base = benign?.header.base as string;
    const flagged = (benign?.lines ?? []).filter(
      (n) => detect(join(base, n), n) || detect(`${base}/${n}`, n),
    );
    expect(flagged).toEqual([]);
  });
});
