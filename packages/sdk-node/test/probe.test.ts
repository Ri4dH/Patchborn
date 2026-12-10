import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import type { ProbeSeenEvent } from "@patchborn/shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPatchbornBlockedError } from "../src/errors.js";
import { PROBE_HEADER, verifyProbe } from "../src/probe.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const key = randomBytes(32);
const sign = (runId: string, nonce: string, k = key) =>
  `${runId}.${nonce}.${createHmac("sha256", k).update(`${runId}.${nonce}`).digest("hex")}`;

describe("probe header verification (docs/08)", () => {
  it("accepts a valid HMAC with any configured key (rotation)", () => {
    expect(verifyProbe(sign("sar_1", "nonce_12345"), [randomBytes(32), key])).toEqual({
      runId: "sar_1",
      nonce: "nonce_12345",
    });
  });
  it.each([
    ["no keys configured", sign("sar_1", "nonce_12345"), []],
    ["wrong key", sign("sar_1", "nonce_12345", randomBytes(32)), [key]],
    ["tampered run id", sign("sar_1", "nonce_12345").replace("sar_1", "sar_2"), [key]],
    ["malformed", "sar_1.short.zz", [key]],
    ["not a string", ["a", "b"], [key]],
  ])("rejects %s", (_n, header, keys) => {
    expect(verifyProbe(header, keys as Buffer[])).toBeNull();
  });
});

describe("probe requests in the SDK (docs/08)", () => {
  const { agent, events } = installForTest();
  const probes: ProbeSeenEvent[] = [];
  let url = "";
  let server: ReturnType<typeof createServer>;
  beforeAll(async () => {
    agent.probeListener = (e) => probes.push(e);
    agent.config = { ...agent.config, probeKeys: [key] };
    server = createServer((req, res) => {
      const name = new URL(req.url ?? "/", "http://x").searchParams.get("name") ?? "";
      readFile(join("/srv/files", name)).then(
        () => res.end("ok"),
        (err: unknown) => {
          res.statusCode = isPatchbornBlockedError(err) ? 403 : 404;
          res.end();
        },
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/?name=${encodeURIComponent("../../etc/no-such-file-for-probe-test")}`;
  });
  afterAll(() => {
    server.close();
    agent.probeListener = null;
  });

  it("a forged header gets no special treatment: blocked as usual", async () => {
    setMode(agent, "block");
    events.length = 0;
    const res = await fetch(url, {
      headers: { [PROBE_HEADER]: sign("sar_x", "nonce_12345", randomBytes(32)) },
    });
    expect(res.status).toBe(403);
    expect(events[0]).toMatchObject({ decision: "blocked", probeRunId: null });
    expect(probes).toEqual([]);
  });

  it("a verified probe is observed (never blocked), tagged with its run, reported once", async () => {
    setMode(agent, "block");
    events.length = 0;
    const header = { [PROBE_HEADER]: sign("sar_ok", "nonce_abcdef") };
    const res = await fetch(url, { headers: header });
    expect(res.status).toBe(404); // reached the sink: monitor mode for probe traffic
    expect(events[0]).toMatchObject({ decision: "detected", probeRunId: "sar_ok" });
    await fetch(url, { headers: header });
    expect(probes.map((p) => [p.type, p.runId, p.nonce])).toEqual([
      ["probe_seen", "sar_ok", "nonce_abcdef"],
    ]);
    setMode(agent, "monitor");
  });
});

describe("shared probe signing matches the SDK", () => {
  it("signProbe(deriveProbeKey(…)) verifies in the SDK", async () => {
    const { deriveProbeKey, signProbe, newProbeNonce } = await import("@patchborn/shared");
    const k = deriveProbeKey("server-secret-server-secret-00000", "env_1");
    const nonce = newProbeNonce();
    expect(verifyProbe(signProbe(k, "sar_7", nonce), [Buffer.from(k, "base64")])).toEqual({
      runId: "sar_7",
      nonce,
    });
    expect(deriveProbeKey("server-secret-server-secret-00000", "env_2")).not.toBe(k);
  });
});
