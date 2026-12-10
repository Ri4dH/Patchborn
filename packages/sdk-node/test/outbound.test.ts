import { createServer, type IncomingMessage, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { findBlockedError } from "../src/errors.js";
import { getState } from "../src/state.js";
import { isWrapped } from "../src/util/patch.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const { agent, events } = installForTest();
const http = createRequire(import.meta.url)("node:http") as typeof import("node:http");

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((_req, res) => res.end("internal-secret"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  events.length = 0;
  setMode(agent, "monitor");
  agent.config = { ...agent.config, ssrfAllowlist: [] };
});

const inRequest = <T>(url: string, fn: () => T): T =>
  getState().als.run(
    createRequestContext(
      { url: "/preview", method: "POST", headers: {}, body: { url } } as unknown as IncomingMessage,
      null,
    ),
    fn,
  );

/** DNS stub: every name resolves to 127.0.0.1 (simulates DNS rebinding to an internal IP). */
const rebindingLookup: LookupFunction = (_host, options, cb) => {
  const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all;
  if (all)
    (cb as (e: null, a: { address: string; family: number }[]) => void)(null, [
      { address: "127.0.0.1", family: 4 },
    ]);
  else (cb as (e: null, a: string, f: number) => void)(null, "127.0.0.1", 4);
};

function httpGet(url: string, lookup?: LookupFunction): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    try {
      const req = http.get(
        { host: u.hostname, port: u.port, path: u.pathname, lookup, agent: false },
        (res) => {
          let body = "";
          res.on("data", (d: Buffer) => {
            body += d.toString();
          });
          res.on("end", () => resolve(body));
        },
      );
      req.on("error", reject);
    } catch (err) {
      reject(err);
    }
  });
}

describe("fetch with an IP literal (immediate check, M2.3)", () => {
  const url = () => `http://127.0.0.1:${port}/latest/meta-data`;

  it("monitor: request goes through and is reported", async () => {
    const body = await inRequest(url(), () => fetch(url()).then((r) => r.text()));
    expect(body).toBe("internal-secret");
    expect(events[0]).toMatchObject({ detector: "ssrf", reason: "SSRF_PRIVATE_IP", sink: "fetch" });
  });

  it("block: fetch rejects with the blocked error", async () => {
    setMode(agent, "block");
    const err = await inRequest(url(), () =>
      fetch(url()).then(
        () => null,
        (e: unknown) => e,
      ),
    );
    expect(findBlockedError(err)).not.toBeNull();
  });

  it("not user-influenced: internal calls are allowed", async () => {
    setMode(agent, "block");
    const body = await inRequest("hello", () => fetch(url()).then((r) => r.text()));
    expect(body).toBe("internal-secret");
    expect(events).toEqual([]);
  });

  it("allowlisted host is allowed", async () => {
    setMode(agent, "block");
    agent.config = { ...agent.config, ssrfAllowlist: ["127.0.0.1"] };
    expect(await inRequest(url(), () => fetch(url()).then((r) => r.text()))).toBe(
      "internal-secret",
    );
  });

  it("fail-open: an internal error lets the request through", async () => {
    setMode(agent, "block");
    const throwing = {
      some() {
        throw new Error("bug");
      },
    } as unknown as string[];
    agent.config = { ...agent.config, ssrfAllowlist: throwing };
    const before = agent.counters.internalErrors;
    expect(await inRequest(url(), () => fetch(url()).then((r) => r.text()))).toBe(
      "internal-secret",
    );
    expect(agent.counters.internalErrors).toBe(before + 1);
  });
});

describe("DNS rebinding: hostname resolves to an internal IP at connect time (local DNS stub)", () => {
  const url = () => `http://rebind.attacker.test:${port}/`;

  it("monitor: reported at connect time with the request's route and input", async () => {
    const body = await inRequest(url(), () => httpGet(url(), rebindingLookup));
    expect(body).toBe("internal-secret");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      detector: "ssrf",
      sink: "http.get",
      input: { source: "body", path: "url" },
    });
  });

  it("block: the socket is destroyed before connecting", async () => {
    setMode(agent, "block");
    const err = await inRequest(url(), () =>
      httpGet(url(), rebindingLookup).then(
        (v) => v,
        (e: unknown) => e,
      ),
    );
    expect(findBlockedError(err)).not.toBeNull();
  });

  it("block via http.get options with a custom lookup: the caller's options are untouched", async () => {
    setMode(agent, "block");
    const http = createRequire(import.meta.url)("node:http") as typeof import("node:http");
    const options = {
      host: "rebind.attacker.test",
      port,
      path: "/",
      lookup: rebindingLookup,
      agent: false,
    };
    const err = await inRequest(
      url(),
      () =>
        new Promise<unknown>((resolve) => {
          const r = http.get(options, () => resolve(null));
          r.on("error", resolve);
        }),
    );
    expect(findBlockedError(err)).not.toBeNull();
    expect(options.lookup).toBe(rebindingLookup);
  });

  it("without user influence the guard is not armed", async () => {
    setMode(agent, "block");
    expect(await inRequest("nothing", () => httpGet(url(), rebindingLookup))).toBe(
      "internal-secret",
    );
  });
});

describe("wrapper identity", () => {
  it("patches http, https, fetch, net and dns", () => {
    const req = createRequire(import.meta.url);
    const https = req("node:https") as typeof import("node:https");
    const net = req("node:net") as typeof import("node:net");
    const dns = req("node:dns") as typeof import("node:dns");
    for (const fn of [
      http.request,
      http.get,
      https.request,
      https.get,
      globalThis.fetch,
      net.Socket.prototype.connect,
      dns.lookup,
      dns.promises.lookup,
    ]) {
      expect(isWrapped(fn)).toBe(true);
    }
    expect(globalThis.fetch.name).toBe("fetch");
  });
});
