import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DetectionEvent } from "@patchborn/shared/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Agent } from "../src/agent.js";
import { ConfigCache } from "../src/config/cache.js";
import { readEnv } from "../src/config/env.js";
import { ConfigPoller } from "../src/config/poller.js";
import { trustedKeys } from "../src/config/public-keys.js";
import { verifySignedConfig } from "../src/config/verify.js";
import { backoffDelay, Reporter } from "../src/reporter/reporter.js";
import type { Transport, TransportResponse } from "../src/reporter/transport.js";
import { sampleConfig, signConfig, testKey } from "./helpers/signing.js";

const key = testKey("k1");
const keys = [{ kid: key.kid, key: key.publicKey }];
const newAgent = () => new Agent(readEnv({ PATCHBORN_TOKEN: "pb_test_x" })); // brand-check: allow (test env object)

class FakeTransport implements Transport {
  calls: { path: string; body: unknown; headers: Record<string, string>; gzip: boolean }[] = [];
  responses: (TransportResponse | Error)[] = [];
  async post(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
    gzip = false,
  ): Promise<TransportResponse> {
    this.calls.push({ path, body, headers, gzip });
    const r = this.responses.shift() ?? { status: 202, headers: {}, body: "" };
    if (r instanceof Error) throw r;
    return r;
  }
}

const ev = (id: string, over: Partial<DetectionEvent> = {}) =>
  ({
    type: "detection",
    id,
    decision: "detected",
    fingerprint: "0123456789abcdef0123456789abcdef",
    ...over,
  }) as DetectionEvent;

describe("verifySignedConfig (M3.3)", () => {
  it("accepts a valid signature from a known key", () => {
    const signed = signConfig(sampleConfig(), key);
    expect(verifySignedConfig(signed, keys)?.version).toBe(3);
  });

  it.each([
    [
      "tampered config",
      (s: ReturnType<typeof signConfig>) => ({ ...s, config: { ...s.config, killSwitch: true } }),
    ],
    ["unknown kid", (s: ReturnType<typeof signConfig>) => ({ ...s, kid: "k9" })],
    ["garbage signature", (s: ReturnType<typeof signConfig>) => ({ ...s, signature: "AAAA" })],
    [
      "invalid mode",
      (s: ReturnType<typeof signConfig>) =>
        signConfig({ ...s.config, modes: { ...s.config.modes, ssrf: "panic" as never } }, key),
    ],
    [
      "expired",
      () => signConfig(sampleConfig({ expiresAt: new Date(Date.now() - 1000).toISOString() }), key),
    ],
    ["not an object", () => "nope" as never],
  ])("rejects %s", (_n, mutate) => {
    expect(verifySignedConfig(mutate(signConfig(sampleConfig(), key)), keys)).toBeNull();
  });

  it("supports two keys for rotation", () => {
    const k2 = testKey("k2");
    const both = [...keys, { kid: "k2", key: k2.publicKey }];
    expect(verifySignedConfig(signConfig(sampleConfig(), k2), both)).not.toBeNull();
  });

  it("trusts env-provided keys only for non-default endpoints (ADR-0011)", () => {
    expect(trustedKeys("https://api.patchborn.io", "k9:abc")).toEqual([]); // brand-check: allow (default endpoint literal)
    expect(trustedKeys("http://127.0.0.1:4000", "k9:abc")).toEqual([{ kid: "k9", key: "abc" }]);
  });
});

describe("endpoint is required for cloud mode", () => {
  it("a token without an endpoint stays local-only (no placeholder host)", () => {
    expect(new Agent(readEnv({ PATCHBORN_TOKEN: "pb_test_x" })).localOnly).toBe(true); // brand-check: allow (test env object)
    expect(
      new Agent(readEnv({ PATCHBORN_TOKEN: "pb_test_x", PATCHBORN_ENDPOINT: "https://pb.example" })) // brand-check: allow (test env object)
        .localOnly,
    ).toBe(false);
  });
});

describe("Reporter (M3.3)", () => {
  let agent: Agent;
  let t: FakeTransport;
  let now: number;
  beforeEach(() => {
    agent = newAgent();
    t = new FakeTransport();
    now = 1_000_000;
  });
  const reporter = (opts = {}) =>
    new Reporter(agent, t, { now: () => now, random: () => 0.5, ...opts });

  it("batches, gzips and posts to /v1/sdk/events", async () => {
    const r = reporter();
    r.enqueue(ev("a"));
    r.enqueue(ev("b"));
    expect(t.calls).toHaveLength(0); // waits for the interval
    await r.flush();
    expect(t.calls[0]).toMatchObject({ path: "/v1/sdk/events", gzip: true });
    expect((t.calls[0]?.body as { events?: unknown[] } | undefined)?.events).toHaveLength(2);
  });

  it("flushes at once for the first blocked event of a fingerprint and at 100 events", async () => {
    const r = reporter();
    r.enqueue(ev("blk", { decision: "blocked" }));
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    for (let i = 0; i < 100; i++) r.enqueue(ev(`e${i}`));
    await vi.waitFor(() => expect(t.calls).toHaveLength(2));
  });

  it("keeps at most 1,000 events and counts the overflow", () => {
    const r = reporter({ flushAt: 1_000_000 });
    for (let i = 0; i < 1005; i++) r.enqueue(ev(`e${i}`, { decision: "detected" }));
    expect(r.pending).toBeLessThanOrEqual(1000);
    expect(agent.counters.droppedEvents).toBeGreaterThan(0);
  });

  it("never has more than one request in flight", async () => {
    const r = reporter({ flushAt: 1_000_000 });
    let release!: () => void;
    t.post = vi.fn(
      () =>
        new Promise<TransportResponse>((res) => {
          release = () => res({ status: 202, headers: {}, body: "" });
        }),
    );
    r.enqueue(ev("a"));
    const p1 = r.flush();
    r.enqueue(ev("b"));
    const p2 = r.flush();
    expect(t.post).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([p1, p2]);
  });

  it("requeues on network errors and 5xx with exponential backoff", async () => {
    const r = reporter();
    t.responses = [new Error("ECONNREFUSED"), { status: 503, headers: {}, body: "" }];
    r.enqueue(ev("a"));
    await r.flush();
    expect(r.pending).toBe(1);
    await r.flush(); // still in backoff: no call
    expect(t.calls).toHaveLength(1);
    now += backoffDelay(0, () => 0.5) + 1;
    await r.flush();
    expect(t.calls).toHaveLength(2);
    expect(r.pending).toBe(1);
  });

  it("honors 429 Retry-After", async () => {
    const r = reporter();
    t.responses = [{ status: 429, headers: { "retry-after": "30" }, body: "" }];
    r.enqueue(ev("a"));
    await r.flush();
    now += 29_000;
    await r.flush();
    expect(t.calls).toHaveLength(1);
    now += 2_000;
    await r.flush();
    expect(t.calls).toHaveLength(2);
  });

  it("stops reporting (but never throws) when the token is rejected", async () => {
    const r = reporter();
    t.responses = [{ status: 401, headers: {}, body: "" }];
    r.enqueue(ev("a"));
    await r.flush();
    r.enqueue(ev("b"));
    await r.flush();
    expect(t.calls).toHaveLength(1);
  });

  it("backoff is capped at 5 minutes", () => {
    expect(backoffDelay(50, () => 1)).toBe(300_000);
    expect(backoffDelay(0, () => 0)).toBe(500);
  });
});

describe("ConfigPoller (M3.3)", () => {
  let agent: Agent;
  let t: FakeTransport;
  beforeEach(() => {
    agent = newAgent();
    t = new FakeTransport();
  });
  afterEach(() => vi.restoreAllMocks());

  it("applies a verified config and sends If-None-Match next time", async () => {
    const p = new ConfigPoller(agent, t, keys, null, { random: () => 0.5 });
    t.responses = [
      { status: 200, headers: {}, body: JSON.stringify(signConfig(sampleConfig(), key)) },
      { status: 304, headers: {}, body: "" },
    ];
    expect(await p.heartbeat()).toBe(57_000);
    expect(agent.config.version).toBe(3);
    expect(agent.config.virtualPatches.has("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(agent.modeFor("sql_injection", "x")).toBe("block");
    await p.heartbeat();
    expect(t.calls[1]?.headers["if-none-match"]).toBe('"3"');
    const body = t.calls[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      instanceId: agent.instanceId,
      nodeVersion: process.version,
      configVersion: null,
    });
    expect((body.hostnameHash as string).length).toBe(16);
  });

  it("keeps the last good config on a bad signature and counts it", async () => {
    const p = new ConfigPoller(agent, t, keys, null);
    const good = signConfig(sampleConfig(), key);
    t.responses = [
      { status: 200, headers: {}, body: JSON.stringify(good) },
      {
        status: 200,
        headers: {},
        body: JSON.stringify({ ...good, config: { ...good.config, version: 4, killSwitch: true } }),
      },
    ];
    await p.heartbeat();
    await p.heartbeat();
    expect(agent.config.version).toBe(3);
    expect(agent.enabled).toBe(true);
    expect(agent.counters.configSignatureErrors).toBe(1);
  });

  it("applies the cloud kill switch", async () => {
    const p = new ConfigPoller(agent, t, keys, null);
    t.responses = [
      {
        status: 200,
        headers: {},
        body: JSON.stringify(signConfig(sampleConfig({ killSwitch: true }), key)),
      },
    ];
    await p.heartbeat();
    expect(agent.enabled).toBe(false);
  });

  it("backs off when the cloud is down and never throws", async () => {
    const p = new ConfigPoller(agent, t, keys, null, { random: () => 0.5 });
    t.responses = [
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
    ];
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) delays.push(await p.heartbeat());
    expect(delays[0]).toBe(57_000);
    expect(delays[6]).toBeGreaterThan(60_000);
    expect(agent.config.version).toBeNull();
  });

  it("persists the last good config and reloads it at startup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pb-cache-"));
    const cache = new ConfigCache("pb_test_token", dir); // brand-check: allow (test token string)
    const p = new ConfigPoller(agent, t, keys, cache);
    t.responses = [
      {
        status: 200,
        headers: {},
        body: JSON.stringify(signConfig(sampleConfig({ version: 9 }), key)),
      },
    ];
    await p.heartbeat();
    await vi.waitFor(() =>
      expect(JSON.parse(readFileSync(cache.file, "utf8")).config.version).toBe(9),
    );
    const fresh = newAgent();
    expect(new ConfigPoller(fresh, t, keys, cache).loadCached()).toBe(true);
    expect(fresh.config.version).toBe(9);
    writeFileSync(
      cache.file,
      JSON.stringify({ config: { ...sampleConfig(), version: 10 }, kid: "k1", signature: "AAAA" }),
    );
    const third = newAgent();
    expect(new ConfigPoller(third, t, keys, cache).loadCached()).toBe(false);
    expect(third.config.version).toBeNull();
  });
});
