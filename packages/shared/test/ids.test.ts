import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { newId, ulid, ulidTime } from "../src/ids.js";

describe("ulid / newId", () => {
  it("produces 26 Crockford base32 chars", () => {
    expect(ulid()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("prefixes ids", () => {
    expect(newId("inc")).toMatch(/^inc_[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("round-trips the timestamp and sorts by time", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 47 }),
        fc.integer({ min: 1, max: 1e9 }),
        (t, d) => {
          expect(ulidTime(ulid(t))).toBe(t);
          expect(ulid(t) < ulid(t + d)).toBe(true);
        },
      ),
    );
  });

  it("is unique in practice", () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => ulid(1)));
    expect(ids.size).toBe(10_000);
  });

  it("rejects malformed ids", () => {
    expect(ulidTime("nope")).toBeNull();
    expect(ulidTime(`inc_${"U".repeat(26)}`)).toBeNull();
  });
});
