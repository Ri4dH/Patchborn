import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "../src/canonical-json.js";

describe("canonicalJson", () => {
  it("sorts keys recursively and emits no whitespace", () => {
    const value = { b: 1, a: { d: [3, { z: true, y: null }], c: "x" } };
    expect(canonicalJson(value)).toBe('{"a":{"c":"x","d":[3,{"y":null,"z":true}]},"b":1}');
  });

  it("is independent of key insertion order", () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });

  it("preserves array order", () => {
    expect(canonicalJson([3, 1, 2])).toBe("[3,1,2]");
  });

  it("escapes strings exactly like JSON.stringify", () => {
    const s = 'quote " backslash \\ newline \n unicode é 😀 \u0001';
    expect(canonicalJson(s)).toBe(JSON.stringify(s));
  });

  it("omits undefined object properties and maps undefined array items to null", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson([undefined, 1])).toBe("[null,1]");
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["bigint", 1n],
    ["function", () => 1],
    ["symbol", Symbol("s")],
    ["top-level undefined", undefined],
  ])("throws on non-JSON value: %s", (_name, value) => {
    expect(() => canonicalJson(value)).toThrow(TypeError);
  });

  it("throws on cycles", () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => canonicalJson(a)).toThrow(TypeError);
  });

  it("allows the same object twice when it is not a cycle", () => {
    const shared = { k: 1 };
    expect(canonicalJson({ a: shared, b: shared })).toBe('{"a":{"k":1},"b":{"k":1}}');
  });

  it("property: round-trips to an equal value and equals for permuted keys", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const out = canonicalJson(value);
        expect(JSON.parse(out)).toEqual(JSON.parse(JSON.stringify(value)));
        expect(canonicalJson(JSON.parse(out))).toBe(out);
      }),
    );
  });
});
