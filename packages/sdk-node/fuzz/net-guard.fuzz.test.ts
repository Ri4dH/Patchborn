import { createServer, type IncomingMessage, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo, LookupFunction } from "node:net";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { findBlockedError } from "../src/errors.js";
import { getState } from "../src/state.js";
import { installForTest, setMode } from "../test/helpers/sdk.js";

/**
 * Connect-time SSRF guard fuzzing (fail-open invariant). Random HTTP requests whose host
 * resolves to loopback through custom `lookup` functions with every calling convention
 * (sync or async callback, single or `all: true` answers, errors), in off/monitor/block.
 * Properties: the guard never raises an uncaught exception (the Node 22 regression of
 * 2026-12-10), a block always reaches the caller as an `error` on the request, and without
 * a block the request completes. Duration: FUZZ_SECONDS; seed: FUZZ_SEED.
 */
const SECONDS = Number(process.env.FUZZ_SECONDS ?? "20");
const SEED = process.env.FUZZ_SEED ? Number(process.env.FUZZ_SEED) : undefined;
const { agent } = installForTest();
const http = createRequire(import.meta.url)("node:http") as typeof import("node:http");

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((_req, res) => res.end("ok"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

type Answer = { kind: "ok"; address: string } | { kind: "error" };
interface LookupShape {
  sync: boolean;
  answer: Answer;
}

/** A custom lookup with the given timing and answer; honors `all: true`. */
function lookupFn(shape: LookupShape): LookupFunction {
  return ((_host: string, options: unknown, cb: (...a: unknown[]) => void) => {
    const all =
      typeof options === "object" && options !== null && (options as { all?: boolean }).all;
    const reply = () => {
      if (shape.answer.kind === "error")
        return cb(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
      const a = shape.answer.address;
      return all ? cb(null, [{ address: a, family: 4 }]) : cb(null, a, 4);
    };
    if (shape.sync) reply();
    else setImmediate(reply);
  }) as LookupFunction;
}

/** Runs one request; resolves with "ok", "blocked" or "error" (never rejects). */
function request(shape: LookupShape, userInfluenced: boolean): Promise<string> {
  const url = `http://fuzz-host.test:${port}/`;
  const ctx = createRequestContext(
    {
      url: "/preview",
      method: "POST",
      headers: {},
      body: { url: userInfluenced ? url : "unrelated" },
    } as unknown as IncomingMessage,
    null,
  );
  return getState().als.run(
    ctx,
    () =>
      new Promise<string>((resolve) => {
        const req = http.get(
          { host: "fuzz-host.test", port, path: "/", lookup: lookupFn(shape), agent: false },
          (res) => {
            res.resume();
            res.on("end", () => resolve("ok"));
          },
        );
        req.on("error", (e) => resolve(findBlockedError(e) ? "blocked" : "error"));
        req.setTimeout(5000, () => req.destroy(new Error("timeout")));
      }),
  );
}

describe("SSRF connect guard fuzzing (fail-open)", () => {
  it(
    `custom lookups never cause uncaught exceptions; blocks reach the caller (${SECONDS}s)`,
    async () => {
      const uncaught: unknown[] = [];
      const onUncaught = (e: unknown) => uncaught.push(e);
      process.on("uncaughtException", onUncaught);
      process.on("unhandledRejection", onUncaught);
      const deadline = Date.now() + SECONDS * 1000;
      let runs = 0;
      try {
        while (Date.now() < deadline) {
          await fc.assert(
            fc.asyncProperty(
              fc.boolean(),
              fc.oneof(
                fc.constant<Answer>({ kind: "error" }),
                // only the address the test server listens on: an unconfigured loopback
                // alias (127.0.0.2 on macOS) makes the connect itself hang, SDK or not
                fc.constant<Answer>({ kind: "ok", address: "127.0.0.1" }),
              ),
              fc.constantFrom("off", "monitor", "block"),
              fc.boolean(),
              async (sync, answer, mode, influenced) => {
                setMode(agent, mode as "off" | "monitor" | "block");
                const r = await request({ sync, answer }, influenced);
                if (answer.kind === "error") expect(r).toBe("error");
                else if (mode === "block" && influenced) expect(r).toBe("blocked");
                else expect(r).toBe("ok");
              },
            ),
            { numRuns: 100, ...(SEED === undefined ? {} : { seed: SEED + runs }) },
          );
          runs += 100;
        }
      } finally {
        process.off("uncaughtException", onUncaught);
        process.off("unhandledRejection", onUncaught);
        setMode(agent, "monitor");
      }
      expect(uncaught).toEqual([]);
    },
    (SECONDS + 120) * 1000,
  );
});
