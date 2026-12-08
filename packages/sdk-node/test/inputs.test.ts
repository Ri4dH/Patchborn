import type { IncomingMessage } from "node:http";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { extractInputs, INPUT_LIMITS } from "../src/inputs/extract.js";
import { getInputs } from "../src/inputs/index.js";

function req(fields: Record<string, unknown>): IncomingMessage {
  return { url: "/", method: "GET", headers: {}, ...fields } as unknown as IncomingMessage;
}

describe("extractInputs (M1.3)", () => {
  it("flattens nested objects and arrays with dotted paths", () => {
    const inputs = extractInputs(
      req({
        body: { user: { name: "bob", tags: ["a", "b"] }, items: [{ id: "x1" }], n: 5, ok: true },
      }),
    );
    expect(inputs).toEqual([
      { source: "body", path: "user.name", value: "bob" },
      { source: "body", path: "user.tags.0", value: "a" },
      { source: "body", path: "user.tags.1", value: "b" },
      { source: "body", path: "items.0.id", value: "x1" },
    ]);
  });

  it("reads query from the URL when no framework parsed it, and Express-style objects", () => {
    expect(extractInputs(req({ url: "/p?sort=name&x=a%27b" }))).toEqual(
      expect.arrayContaining([
        { source: "query", path: "sort", value: "name" },
        { source: "query", path: "x", value: "a'b" },
      ]),
    );
    expect(extractInputs(req({ query: { q: ["1", "2"] } }))).toEqual(
      expect.arrayContaining([
        { source: "query", path: "q.0", value: "1" },
        { source: "query", path: "q.1", value: "2" },
      ]),
    );
  });

  it("collects params, cookies (parsed or header), selected headers and path segments", () => {
    const inputs = extractInputs(
      req({
        url: "/api/files/..%2F..%2Fetc",
        params: { id: "7" },
        headers: {
          cookie: 'sid=abc; theme="dark"',
          "user-agent": "curl",
          "x-forwarded-for": "1.2.3.4",
          authorization: "Bearer secret",
          accept: "*/*",
        },
      }),
    );
    expect(inputs).toEqual(
      expect.arrayContaining([
        { source: "params", path: "id", value: "7" },
        { source: "cookies", path: "sid", value: "abc" },
        { source: "cookies", path: "theme", value: "dark" },
        { source: "headers", path: "user-agent", value: "curl" },
        { source: "headers", path: "x-forwarded-for", value: "1.2.3.4" },
        { source: "url", path: "segments.2", value: "..%2F..%2Fetc" },
        { source: "url", path: "segments.2", value: "../../etc" },
      ]),
    );
    expect(inputs.some((i) => i.value.includes("Bearer"))).toBe(false);
    expect(inputs.some((i) => i.value === "*/*")).toBe(false);
  });

  it("prefers req.cookies when a cookie parser populated it", () => {
    const inputs = extractInputs(req({ cookies: { a: "1" }, headers: { cookie: "b=2" } }));
    expect(inputs).toContainEqual({ source: "cookies", path: "a", value: "1" });
    expect(inputs.some((i) => i.path === "b")).toBe(false);
  });

  it("adds URL-decoded variants once (not twice)", () => {
    const inputs = extractInputs(req({ body: { v: "%2527" } }));
    expect(inputs.map((i) => i.value)).toEqual(["%2527", "%27"]);
  });

  it("adds leaves of JSON-looking strings, up to depth 5", () => {
    const inputs = extractInputs(req({ body: { data: '{"a":{"b":"deep"},"list":["x"]}' } }));
    expect(inputs).toEqual(
      expect.arrayContaining([
        { source: "body", path: "data", value: '{"a":{"b":"deep"},"list":["x"]}' },
        { source: "body", path: "data.a.b", value: "deep" },
        { source: "body", path: "data.list.0", value: "x" },
      ]),
    );
    let nested = '"leaf"';
    for (let i = 0; i < 7; i++)
      nested = JSON.stringify({ k: JSON.parse(nested) === "leaf" ? "leaf" : nested });
    const deep = extractInputs(req({ body: { s: nested } }));
    expect(deep.length).toBeLessThanOrEqual(1 + INPUT_LIMITS.maxJsonDepth);
  });

  it("handles string bodies, skips empty strings, buffers and non-strings", () => {
    expect(extractInputs(req({ body: "raw text" }))).toEqual([
      { source: "body", path: "", value: "raw text" },
    ]);
    expect(extractInputs(req({ body: { e: "", b: Buffer.from("x"), n: 1 } }))).toEqual([]);
  });

  it("caps leaves at 500 and values at 4 KB", () => {
    const body = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`k${i}`, `v${i}`]));
    expect(extractInputs(req({ body }))).toHaveLength(INPUT_LIMITS.maxLeaves);
    const long = extractInputs(req({ body: { big: "x".repeat(100_000) } }));
    expect(long[0]?.value.length).toBe(INPUT_LIMITS.maxValueChars);
  });

  it("survives cycles, deep nesting and throwing getters", () => {
    const cyc: Record<string, unknown> = { a: "1" };
    cyc.self = cyc;
    let deep: Record<string, unknown> = { leaf: "bottom" };
    for (let i = 0; i < 1000; i++) deep = { d: deep };
    const evil = { ok: "fine" };
    Object.defineProperty(evil, "boom", {
      enumerable: true,
      get() {
        throw new Error("getter");
      },
    });
    expect(extractInputs(req({ body: cyc }))).toEqual([{ source: "body", path: "a", value: "1" }]);
    expect(extractInputs(req({ body: deep }))).toEqual([]);
    expect(extractInputs(req({ body: evil }))).toEqual([
      { source: "body", path: "ok", value: "fine" },
    ]);
    const throwing = req({});
    Object.defineProperty(throwing, "query", {
      get() {
        throw new Error("query getter");
      },
    });
    expect(() => extractInputs(throwing)).not.toThrow();
  });

  it("never throws and respects limits for arbitrary JSON bodies", () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.string(), (body, url) => {
        const out = extractInputs(req({ body, url: `/${url}` }));
        expect(out.length).toBeLessThanOrEqual(INPUT_LIMITS.maxLeaves);
        for (const i of out) {
          expect(i.value.length).toBeGreaterThan(0);
          expect(i.value.length).toBeLessThanOrEqual(INPUT_LIMITS.maxValueChars);
        }
      }),
    );
  });
});

describe("getInputs memoization", () => {
  it("memoizes per request and re-extracts when middleware replaces req.body", () => {
    const r = req({ body: undefined }) as IncomingMessage & { body?: unknown };
    const ctx = createRequestContext(r, null);
    const first = getInputs(ctx);
    expect(getInputs(ctx)).toBe(first);
    r.body = { name: "late" };
    expect(getInputs(ctx)).toContainEqual({ source: "body", path: "name", value: "late" });
  });
});
