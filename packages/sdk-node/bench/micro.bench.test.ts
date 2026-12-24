import type { IncomingMessage } from "node:http";
import { afterAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { type SinkSpec, wrapSink } from "../src/sinks/sink.js";
import { sqlOperation } from "../src/sinks/sql-args.js";
import { getState } from "../src/state.js";
import { installForTest, setMode } from "../test/helpers/sdk.js";
import { report, sampleBest, withinLatencyBudget } from "./sampler.js";

const { agent } = installForTest();
setMode(agent, "monitor");

const spec: SinkSpec = {
  name: "bench.query",
  family: "bench",
  level: "client",
  extract: (a) => sqlOperation("postgres", a[0]),
  convention: () => "promise",
};
const noop = function query(this: unknown, ..._args: unknown[]): unknown {
  return undefined;
};
const wrapped = wrapSink(spec, noop);

/** A realistic request: query string, JSON body with ~20 leaves, headers. */
function realisticRequest(): IncomingMessage {
  return {
    url: "/api/orders?page=2&sort=created_at&status=open&q=blue%20shoes",
    method: "GET",
    headers: {
      "user-agent": "Mozilla/5.0 (Macintosh)",
      host: "shop.example.com",
      referer: "https://shop.example.com/",
    },
    body: {
      customer: { name: "Siobhan O'Brien", email: "s.obrien@example.com", phone: "+1 555 0100" },
      items: [
        { sku: "SKU-1001", qty: "2", note: "gift wrap please" },
        { sku: "SKU-2002", qty: "1", note: "" },
      ],
      address: { line1: "12 Baker St", city: "London", zip: "NW1 6XE", country: "GB" },
      coupon: "WINTER25",
    },
  } as unknown as IncomingMessage;
}

/** No input value occurs in this text: the fast `includes` filter rejects every input. */
const MISS_QUERY = `SELECT o.id, o.placed_at, o.state, c.full_name FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.org_id = $1 AND o.state = $3 ORDER BY o.placed_at DESC LIMIT 50 OFFSET $4`;
/** A realistic query where the allowlisted sort value occurs (single identifier: safe). */
const SORT_QUERY = `SELECT o.id, o.created_at, o.status FROM orders o WHERE o.org_id = $1 ORDER BY o.created_at DESC LIMIT 50`;

function eightKbQuery(i: number, value: string): string {
  let q = `SELECT id, name, note FROM items WHERE note = '${value}' AND tag IN (`;
  let k = 0;
  while (q.length < 8000) q += `'tag_${k++}', `;
  return `${q}'end') /* ${i} */`;
}

afterAll(() => {
  console.log(JSON.stringify({ bench: "micro", ...report }, null, 2));
});

describe("SDK micro benchmarks (docs/04 §Performance)", () => {
  it("sink call without user input in the operation: < 5 µs p99", () => {
    const ctx = createRequestContext(realisticRequest(), null);
    const stats = getState().als.run(ctx, () =>
      sampleBest(() => wrapped.call(null, MISS_QUERY, [1, "open", 0])),
    );
    report.sinkMiss = stats;
    expect(withinLatencyBudget(stats.p99Micros, 5), JSON.stringify(stats)).toBe(true);
  });

  it("sink call where a benign input occurs as a single identifier (cached tokens)", () => {
    const ctx = createRequestContext(realisticRequest(), null);
    const stats = getState().als.run(ctx, () =>
      sampleBest(() => wrapped.call(null, SORT_QUERY, [1])),
    );
    report.sinkBenignMatchCached = stats;
    expect(stats.p99Micros).toBeLessThan(50);
  });

  it("sink call with a match and full tokenization of an 8 KB query: < 200 µs p99", () => {
    const ctx = createRequestContext(realisticRequest(), null);
    // 2,000 distinct texts cycled through a 500-entry LRU: every call re-tokenizes
    const queries = Array.from({ length: 2_000 }, (_, i) => eightKbQuery(i, "gift wrap please"));
    const stats = getState().als.run(ctx, () =>
      sampleBest((i) => wrapped.call(null, queries[i % queries.length]), 20_000, 2_000),
    );
    report.sinkMatch8kb = stats;
    expect(withinLatencyBudget(stats.p99Micros, 200), JSON.stringify(stats)).toBe(true);
  });

  it("added work per realistic request (context + 5 queries): < 1 ms p99", () => {
    const queries = [MISS_QUERY, SORT_QUERY, MISS_QUERY, SORT_QUERY, MISS_QUERY];
    const stats = sampleBest(
      () => {
        const ctx = createRequestContext(realisticRequest(), null);
        getState().als.run(ctx, () => {
          for (const q of queries) wrapped.call(null, q, [1, "open", 0]);
        });
      },
      20_000,
      5_000,
    );
    report.perRequest = stats;
    expect(withinLatencyBudget(stats.p99Micros, 1000), JSON.stringify(stats)).toBe(true);
  });

  it("static file request (fs.stat + createReadStream inspection): < 50 µs p99 (M2.2)", () => {
    const fsSpec = (name: string): SinkSpec => ({
      name,
      family: "fs",
      level: "client",
      extract: (a) => ({ kind: "path", paths: [String(a[0])], op: name }),
      convention: () => "sync",
    });
    const stat = wrapSink(fsSpec("fs.stat"), noop);
    const stream = wrapSink(fsSpec("fs.createReadStream"), noop);
    const file = "/srv/app/public/css/app.css";
    const stats = sampleBest(() => {
      const req = {
        url: "/static/css/app.css",
        method: "GET",
        headers: { "user-agent": "Mozilla/5.0", host: "a.test" },
      };
      const ctx = createRequestContext(req as unknown as IncomingMessage, null);
      getState().als.run(ctx, () => {
        stat.call(null, file);
        stream.call(null, file);
      });
    });
    report.staticRequest = stats;
    expect(withinLatencyBudget(stats.p99Micros, 50), JSON.stringify(stats)).toBe(true);
  });

  it("first sink call of a request (input extraction included)", () => {
    const stats = sampleBest(() => {
      const ctx = createRequestContext(realisticRequest(), null);
      getState().als.run(ctx, () => wrapped.call(null, MISS_QUERY));
    });
    report.firstSinkCall = stats;
    expect(stats.p99Micros).toBeLessThan(200);
  });
});
