import { describe, expect, it } from "vitest";
import { analyzeUrl } from "../src/detectors/ssrf.js";
import { readCorpora } from "./helpers/corpora.js";

const [attack] = readCorpora("ssrf/attack");
const [benign] = readCorpora("ssrf/benign");

function analyze(raw: string) {
  let href: string;
  try {
    href = new URL(raw).href; // what fetch / http.request actually connect to
  } catch {
    return "unparseable";
  }
  return analyzeUrl({ kind: "url", url: href, allowlist: [] }, [
    { source: "body", path: "url", value: raw },
  ]).kind;
}

describe("SSRF corpora", () => {
  it("has ≥ 30 attack and ≥ 100 benign URLs", () => {
    expect(attack?.lines.length).toBeGreaterThanOrEqual(30);
    expect(benign?.lines.length).toBeGreaterThanOrEqual(100);
  });

  it("detects every attack URL at request creation", () => {
    const missed = (attack?.lines ?? [])
      .filter((u) => analyze(u) !== "detect")
      .map((u) => `${u} → ${analyze(u)}`);
    expect(missed).toEqual([]);
  });

  it("never detects benign public URLs (names are deferred to connect time)", () => {
    expect((benign?.lines ?? []).filter((u) => analyze(u) === "detect")).toEqual([]);
  });
});
