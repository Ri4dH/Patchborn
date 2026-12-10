import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkNoSql } from "../src/detectors/nosql.js";
import { extractInputs } from "../src/inputs/extract.js";
import { collectOperatorInputs, type Fields } from "../src/inputs/operators.js";

/** Runs the detector for a request (parsed fields) and the filters the app built from it. */
function detect(fields: Fields, build: (f: Required<Fields>) => unknown[]): string | null {
  const full = { query: {}, body: {}, params: {}, cookies: {}, ...fields } as Required<Fields>;
  const req = { url: "/", headers: {}, ...full } as never;
  const r = checkNoSql(
    { kind: "nosql", filters: build(full) },
    collectOperatorInputs(full),
    extractInputs(req),
  );
  return r ? r.reason : null;
}
const body = (b: Record<string, unknown>) => ({ body: b });

const OPERATORS: unknown[] = [
  { $ne: null },
  { $ne: "" },
  { $gt: "" },
  { $gte: "" },
  { $lt: "~" },
  { $regex: ".*" },
  { $regex: "^a", $options: "i" },
  { $in: ["admin"] },
  { $nin: [] },
  { $exists: true },
  { $type: 2 },
  { $expr: { $eq: [1, 1] } },
  { $not: { $eq: "x" } },
  { $where: "1" },
  { $elemMatch: { $ne: null } },
];

describe("NoSQL detector: attacks (M6.3, ≥ 30 vectors)", () => {
  const attacks: [string, Fields, (f: Required<Fields>) => unknown[]][] = [];
  for (const op of OPERATORS) {
    const label = JSON.stringify(op);
    attacks.push([
      `body field ${label}`,
      body({ username: "admin", password: op }),
      (f) => [
        {
          username: (f.body as Record<string, unknown>).username,
          password: (f.body as Record<string, unknown>).password,
        },
      ],
    ]);
    attacks.push([
      `qs-parsed query ${label}`,
      { query: { password: op } },
      (f) => [{ password: (f.query as Record<string, unknown>).password }],
    ]);
  }
  attacks.push([
    "whole body as filter",
    body({ username: "admin", password: { $ne: null } }),
    (f) => [f.body],
  ]);
  attacks.push([
    "copied (not same object) into filter",
    body({ password: { $ne: null } }),
    (f) => [{ password: structuredClone((f.body as Record<string, unknown>).password) }],
  ]);
  attacks.push([
    "JSON string parsed by the app",
    { query: { filter: '{"password":{"$ne":null}}' } },
    (f) => [JSON.parse((f.query as Record<string, string>).filter as string)],
  ]);
  attacks.push([
    "update operator injection",
    body({ $set: { role: "admin" } }),
    (f) => [{ _id: 1 }, f.body],
  ]);
  attacks.push([
    "aggregate $match",
    body({ owner: { $ne: "me" } }),
    (f) => [{ owner: (f.body as Record<string, unknown>).owner }],
  ]);
  attacks.push([
    "$where built from request text",
    { query: { name: "x' || '1'=='1" } },
    (f) => [{ $where: `this.name == '${(f.query as Record<string, string>).name}'` }],
  ]);
  attacks.push([
    "$function body from request text",
    body({ code: "return true" }),
    (f) => [
      {
        $expr: {
          $function: { body: (f.body as Record<string, string>).code, args: [], lang: "js" },
        },
      },
    ],
  ]);

  it("has at least 30 attack vectors", () => {
    expect(attacks.length).toBeGreaterThanOrEqual(30);
  });
  it.each(attacks)("detects %s", (_n, fields, build) => {
    expect(detect(fields, build)).toMatch(/^NOSQL_(OPERATOR|WHERE)$/);
  });
});

describe("NoSQL detector: benign (≥ 100 vectors)", () => {
  const benign: [string, Fields, (f: Required<Fields>) => unknown[]][] = [];
  const strings = [
    "alice",
    "$100",
    "price $5",
    "$ne",
    "$where",
    "a$b",
    "{not json",
    "[1,2]",
    "o'brien",
    "100%",
    "",
    "日本",
  ];
  for (const s of strings) {
    benign.push([
      `string ${JSON.stringify(s)} as equality`,
      body({ name: s }),
      (f) => [{ name: (f.body as Record<string, string>).name }],
    ]);
    benign.push([
      `string ${JSON.stringify(s)} in app-built $regex`,
      { query: { q: s } },
      (f) => [
        {
          name: {
            $regex: ((f.query as Record<string, string>).q as string).replace(
              /[.*+?^${}()|[\]\\]/g,
              "\\$&",
            ),
            $options: "i",
          },
        },
      ],
    ]);
    benign.push([
      `string ${JSON.stringify(s)} in app-built $in`,
      body({ tag: s }),
      (f) => [{ tags: { $in: [(f.body as Record<string, string>).tag] } }],
    ]);
    benign.push([
      `string ${JSON.stringify(s)} with app-built $ne`,
      body({ name: s }),
      (f) => [{ name: (f.body as Record<string, string>).name, deletedAt: { $ne: null } }],
    ]);
  }
  for (const n of [0, 1, 18, -5, 3.5, 1e9]) {
    benign.push([
      `number ${n} in app-built $gt`,
      { query: { age: String(n) } },
      (f) => [{ age: { $gt: Number((f.query as Record<string, string>).age) } }],
    ]);
    benign.push([
      `number ${n} in $lte and $gte`,
      { query: { min: String(n) } },
      (f) => [{ price: { $gte: Number((f.query as Record<string, string>).min), $lte: 1e12 } }],
    ]);
    benign.push([
      `number ${n} as page`,
      { query: { page: String(n) } },
      () => [{ status: { $in: ["active", "pending"] } }],
    ]);
  }
  for (const obj of [
    { city: "Berlin" },
    { a: { b: { c: "d" } } },
    { tags: ["x", "y"] },
    { "a.b": 1 },
    { list: [{ id: 1 }, { id: 2 }] },
  ]) {
    benign.push([
      `object without operators ${JSON.stringify(obj)}`,
      body({ filter: obj }),
      (f) => [{ address: (f.body as Record<string, unknown>).filter }],
    ]);
    benign.push([
      `whole body without operators ${JSON.stringify(obj)}`,
      body(obj),
      (f) => [f.body],
    ]);
  }
  // operator input present but never reaches the filter (sanitized or ignored)
  for (const op of OPERATORS) {
    benign.push([
      `sanitized ${JSON.stringify(op)} (String())`,
      body({ password: op }),
      (f) => [{ password: String((f.body as Record<string, unknown>).password) }],
    ]);
    benign.push([
      `ignored ${JSON.stringify(op)}`,
      body({ password: op }),
      () => [{ username: "admin" }],
    ]);
  }
  benign.push([
    "app-built $where without request text",
    { query: { name: "alice" } },
    () => [{ $where: "this.score > 10" }],
  ]);
  benign.push([
    "short request text inside $where",
    { query: { x: "a" } },
    () => [{ $where: "this.a > 1" }],
  ]);
  for (const s of ["alice", "bob", "carol", "dave", "eve", "mallory"]) {
    benign.push([
      `update with $set built by the app (${s})`,
      body({ name: s }),
      (f) => [{ _id: 1 }, { $set: { name: (f.body as Record<string, string>).name } }],
    ]);
  }

  it("has at least 100 benign vectors", () => {
    expect(benign.length).toBeGreaterThanOrEqual(100);
  });
  it.each(benign)("does not flag %s", (_n, fields, build) => {
    expect(detect(fields, build)).toBeNull();
  });
});

describe("NoSQL detector: properties", () => {
  const scalar = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.integer(),
    fc.boolean(),
    fc.constant(null),
  );
  it("filters built by the app from scalar inputs are never flagged", () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.string({ minLength: 1, maxLength: 10 }).filter((k) => !k.startsWith("$")),
          scalar,
          { maxKeys: 6 },
        ),
        fc.constantFrom("$eq", "$ne", "$gt", "$lt", "$in", "$regex"),
        (fields, op) => {
          const filter = Object.fromEntries(
            Object.entries(fields).map(([k, v]) => [k, { [op]: op === "$in" ? [v] : v }]),
          );
          return detect(body(fields), () => [filter]) === null;
        },
      ),
      { numRuns: 300 },
    );
  });
  it("an operator object from the request is always found when passed through", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...OPERATORS),
        fc
          .string({ minLength: 1, maxLength: 12 })
          .filter((k) => !k.startsWith("$") && !k.includes(".")),
        (op, field) => {
          return (
            detect(body({ [field]: op }), (f) => [
              { [field]: (f.body as Record<string, unknown>)[field] },
            ]) === "NOSQL_OPERATOR"
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("NoSQL detector: renamed fields and identity loss", () => {
  it("a re-parsed operator object under a renamed field is found with medium confidence", () => {
    const fields = { query: { name: { $regex: ".*" } } };
    const r = checkNoSql(
      { kind: "nosql", filters: [{ username: { $regex: ".*" } }] },
      collectOperatorInputs(fields),
      [],
    );
    expect(r).toMatchObject({
      reason: "NOSQL_OPERATOR",
      confidence: "medium",
      input: { source: "query", path: "name" },
    });
  });
  it("trade-off: a request carrying a stray operator object that equals the app's own is reported (medium)", () => {
    // legitimate clients do not send {"$ne": null}; the request is suspicious either way
    const r = checkNoSql(
      { kind: "nosql", filters: [{ deletedAt: { $ne: null } }] },
      collectOperatorInputs({ body: { comment: { $ne: null } } }),
      [],
    );
    expect(r?.confidence).toBe("medium");
  });
});

describe("NoSQL detector: values JSON cannot represent (security pass)", () => {
  const hostile = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error("ownKeys trap");
      },
    },
  );

  it("canonicalJson and hasOperatorKey never throw", async () => {
    const { canonicalJson, hasOperatorKey } = await import("../src/inputs/operators.js");
    expect(canonicalJson({ $gt: 10n })).toBeNull();
    expect(canonicalJson(hostile)).toBeNull();
    expect(hasOperatorKey(hostile)).toBe(false);
  });

  it("a BigInt or a hostile object in the app's filter does not switch detection off", () => {
    // identity is lost (re-parsed request), so the structural match path runs
    const fields = { body: { password: { $ne: null } } };
    const r = checkNoSql(
      {
        kind: "nosql",
        filters: [{ tenant: { $gte: 5n }, meta: hostile, password: { $ne: null } }],
      },
      collectOperatorInputs(fields),
      [],
    );
    expect(r?.reason).toBe("NOSQL_OPERATOR");
  });
});
