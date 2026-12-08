import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { type AnyFunction, isWrapped, unwrap, wrapMethod } from "../src/util/patch.js";
import { SDK_VERSION } from "../src/version.js";

function makeTarget() {
  function original(this: { base: number }, a: number, b: number): number {
    return this.base + a + b;
  }
  (original as unknown as Record<symbol, unknown>)[promisify.custom] = () => "custom";
  (original as unknown as Record<string, unknown>).native = "native-prop";
  return { base: 10, fn: original };
}

describe("wrapMethod", () => {
  it("preserves this, arguments, return value, name, length and own properties", () => {
    const target = makeTarget();
    const seen: unknown[][] = [];
    const ok = wrapMethod(
      target,
      "fn",
      (orig) =>
        function (this: unknown, ...args: unknown[]) {
          seen.push(args);
          return orig.apply(this, args);
        },
    );
    expect(ok).toBe(true);
    expect(target.fn(1, 2)).toBe(13);
    expect(seen).toEqual([[1, 2]]);
    expect(target.fn.name).toBe("original");
    expect(target.fn.length).toBe(2);
    expect((target.fn as unknown as Record<symbol, () => string>)[promisify.custom]?.()).toBe(
      "custom",
    );
    expect((target.fn as unknown as Record<string, unknown>).native).toBe("native-prop");
    expect(isWrapped(target.fn)).toBe(true);
    expect(unwrap(target.fn as unknown as AnyFunction).name).toBe("original");
  });

  it("never double-wraps", () => {
    const target = makeTarget();
    const factory = (orig: AnyFunction) =>
      function (this: unknown, ...args: unknown[]) {
        return orig.apply(this, args);
      };
    expect(wrapMethod(target, "fn", factory)).toBe(true);
    expect(wrapMethod(target, "fn", factory)).toBe(false);
  });

  it("skips non-functions and accessors", () => {
    const target = { n: 1 } as Record<string, unknown>;
    Object.defineProperty(target, "g", { get: () => () => 1, configurable: true });
    const factory = (o: AnyFunction) => o;
    expect(wrapMethod(target, "n", factory)).toBe(false);
    expect(wrapMethod(target, "g", factory)).toBe(false);
  });

  it("shadows inherited methods with an own property", () => {
    class Base {
      hello(): string {
        return "hi";
      }
    }
    const instance = new Base();
    expect(
      wrapMethod(
        Base.prototype,
        "hello",
        (o) =>
          function (this: unknown) {
            return `${String(o.call(this))}!`;
          },
      ),
    ).toBe(true);
    expect(instance.hello()).toBe("hi!");
  });
});

describe("SDK_VERSION", () => {
  it("matches package.json", () => {
    expect(SDK_VERSION).toBe(pkg.version);
  });
});
