import type { IncomingMessage } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { sqlDetector } from "../src/detectors/sql.js";
import { BLOCKED_CODE, isPatchbornBlockedError } from "../src/errors.js";
import { type SinkSpec, wrapSink } from "../src/sinks/sink.js";
import { sqlOperation } from "../src/sinks/sql-args.js";
import { getState } from "../src/state.js";
import { inheritIdentity } from "../src/util/patch.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const { agent, events } = installForTest();

const ATTACK = "1 OR 1=1";
const req = (q: string) =>
  ({
    url: `/x?q=${encodeURIComponent(q)}`,
    method: "GET",
    headers: {},
  }) as unknown as IncomingMessage;
const inRequest = <T>(q: string, fn: () => T): T =>
  getState().als.run(createRequestContext(req(q), null), fn);

function spec(level: SinkSpec["level"], convention: SinkSpec["convention"]): SinkSpec {
  return {
    name: "test.query",
    family: "test",
    level,
    extract: (a) => sqlOperation("postgres", a[0]),
    convention,
  };
}

function makeTarget() {
  const calls: unknown[][] = [];
  const self = { tag: "self" };
  function query(this: unknown, ...args: unknown[]): unknown {
    calls.push([this, ...args]);
    const cb = args.find((a) => typeof a === "function") as
      | ((e: null, r: string) => void)
      | undefined;
    if (cb) {
      cb(null, "cb-result");
      return undefined;
    }
    return "sync-result";
  }
  return { calls, self, query };
}

beforeEach(() => {
  events.length = 0;
  setMode(agent, "block");
  vi.restoreAllMocks();
});

describe("wrapSink fail-open (docs/11)", () => {
  it.each([
    [
      "detector throws an Error",
      () =>
        vi.spyOn(sqlDetector, "check").mockImplementation(() => {
          throw new Error("x");
        }),
    ],
    [
      "detector throws a TypeError",
      () =>
        vi.spyOn(sqlDetector, "check").mockImplementation(() => {
          throw new TypeError("y");
        }),
    ],
  ])("%s → original called with identical this/args and result, error counted", (_n, sabotage) => {
    sabotage();
    const t = makeTarget();
    const wrapped = inheritIdentity(
      wrapSink(
        spec("client", () => "sync"),
        t.query,
      ),
      t.query,
    );
    const before = agent.counters.internalErrors;
    const cb = () => {};
    const result = inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`, [1], cb));
    expect(result).toBe(undefined);
    expect(t.calls).toEqual([[t.self, `SELECT ${ATTACK}`, [1], cb]]);
    expect(agent.counters.internalErrors).toBe(before + 1);
  });

  it("extract throwing is fail-open too", () => {
    const t = makeTarget();
    const bad: SinkSpec = {
      ...spec("client", () => "sync"),
      extract: () => {
        throw new Error("extract");
      },
    };
    const wrapped = wrapSink(bad, t.query);
    expect(inRequest(ATTACK, () => wrapped.call(t.self, "x"))).toBe("sync-result");
  });

  it("convention throwing is fail-open (query runs)", () => {
    const t = makeTarget();
    const bad: SinkSpec = {
      ...spec("client", () => {
        throw new Error("conv");
      }),
    };
    const wrapped = wrapSink(bad, t.query);
    expect(inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`))).toBe("sync-result");
  });

  it("disabled agent (kill switch) passes straight through", () => {
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "sync"),
      t.query,
    );
    agent.config = { ...agent.config, killSwitch: true };
    try {
      expect(inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`))).toBe("sync-result");
    } finally {
      agent.config = { ...agent.config, killSwitch: false };
    }
  });
});

describe("blocking conventions", () => {
  it("sync: throws PatchbornBlockedError and never calls the original", () => {
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "sync"),
      t.query,
    );
    let caught: unknown;
    try {
      inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`));
    } catch (err) {
      caught = err;
    }
    expect(isPatchbornBlockedError(caught)).toBe(true);
    expect((caught as Error).message).toBe("Request blocked by Patchborn (sql_injection)");
    expect(t.calls).toEqual([]);
  });

  it("promise: returns a rejected promise", async () => {
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "promise"),
      t.query,
    );
    const p = inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`)) as Promise<unknown>;
    await expect(p).rejects.toMatchObject({ code: BLOCKED_CODE, detector: "sql_injection" });
  });

  it("callback: calls the callback asynchronously with the error", async () => {
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "callback"),
      t.query,
    );
    let sync = true;
    const err = await new Promise<unknown>((resolve) => {
      inRequest(ATTACK, () =>
        wrapped.call(t.self, `SELECT ${ATTACK}`, (e: unknown) => resolve([e, sync])),
      );
      sync = false;
    });
    expect(isPatchbornBlockedError((err as unknown[])[0])).toBe(true);
    expect((err as unknown[])[1]).toBe(false);
  });

  it("monitor: runs the original and reports once per fingerprint per request", () => {
    setMode(agent, "monitor");
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "sync"),
      t.query,
    );
    inRequest(ATTACK, () => {
      wrapped.call(t.self, `SELECT ${ATTACK}`);
      wrapped.call(t.self, `SELECT ${ATTACK}`);
    });
    expect(t.calls).toHaveLength(2);
    expect(events).toHaveLength(1);
    expect(events[0]?.decision).toBe("detected");
  });

  it("mode off: allowed without an event", () => {
    setMode(agent, "off");
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "sync"),
      t.query,
    );
    expect(inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`))).toBe("sync-result");
    expect(events).toEqual([]);
  });

  it("virtual patch forces block for its fingerprint even in monitor", () => {
    setMode(agent, "monitor");
    const t = makeTarget();
    const wrapped = wrapSink(
      spec("client", () => "sync"),
      t.query,
    );
    inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`));
    const fp = events[0]?.fingerprint as string;
    agent.config = { ...agent.config, virtualPatches: new Set([fp]) };
    try {
      expect(() => inRequest(ATTACK, () => wrapped.call(t.self, `SELECT ${ATTACK}`))).toThrow(
        /blocked/,
      );
      expect(events[1]).toMatchObject({ decision: "blocked", virtualPatch: true });
    } finally {
      agent.config = { ...agent.config, virtualPatches: new Set() };
    }
  });
});

describe("pool → client nesting", () => {
  it("a client call made by a pool wrapper with the same text is not inspected twice", () => {
    setMode(agent, "monitor");
    const client = makeTarget();
    const clientWrapped = wrapSink(
      spec("client", () => "sync"),
      client.query,
    );
    const pool = wrapSink(
      spec("pool", () => "sync"),
      function poolQuery(this: unknown, text: unknown) {
        return clientWrapped.call(this, text);
      },
    );
    const spy = vi.spyOn(sqlDetector, "check");
    inRequest(ATTACK, () => pool.call({}, `SELECT ${ATTACK}`));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(client.calls).toHaveLength(1);
  });
});
