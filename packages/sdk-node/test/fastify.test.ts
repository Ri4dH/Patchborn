import { mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isPatchbornBlockedError } from "../src/errors.js";
import { installForTest, requireCjs, setMode } from "./helpers/sdk.js";

// install before Fastify loads (as --import would)
const { agent, events } = installForTest();
const Fastify = requireCjs("fastify") as typeof import("fastify").default;

const base = mkdtempSync(join(tmpdir(), "pb-fastify-"));
writeFileSync(join(base, "ok.txt"), "public");
writeFileSync(join(base, "..", "pb-fastify-secret.txt"), "TOPSECRET");
let url = "";
let close: () => Promise<void>;

beforeAll(async () => {
  const app = Fastify();
  // an app hook that reads a file before validation: params/query must already be known
  app.post<{ Params: { dir: string }; Body: { name: string }; Querystring: { as?: string } }>(
    "/files/:dir",
    async (request, reply) => {
      try {
        return await readFile(join(base, request.body.name), "utf8");
      } catch (err) {
        return reply.code(isPatchbornBlockedError(err) ? 403 : 404).send("no");
      }
    },
  );
  app.get<{ Params: { name: string } }>("/raw/:name", async (request) =>
    readFile(join(base, request.params.name), "utf8").catch(() => "missing"),
  );
  await app.listen({ host: "127.0.0.1", port: 0 });
  const addr = app.server.address() as { port: number };
  url = `http://127.0.0.1:${addr.port}`;
  close = () => app.close();
});
afterAll(async () => {
  await close?.();
});

describe("Fastify adapter (M6.1)", () => {
  it("sees the parsed JSON body and the route template", async () => {
    setMode(agent, "monitor");
    events.length = 0;
    const res = await fetch(`${url}/files/docs?as=text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "../pb-fastify-secret.txt" }),
    });
    expect(await res.text()).toBe("TOPSECRET"); // monitor mode: reported, not blocked
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      detector: "path_traversal",
      decision: "detected",
      route: { method: "POST", template: "/files/:dir", path: "/files/docs" },
      input: { source: "body", path: "name" },
    });
  });

  it("sees route params and blocks in block mode", async () => {
    setMode(agent, "block");
    events.length = 0;
    const res = await fetch(`${url}/raw/${encodeURIComponent("../pb-fastify-secret.txt")}`);
    expect(await res.text()).not.toContain("TOPSECRET");
    expect(events[0]).toMatchObject({
      decision: "blocked",
      route: { template: "/raw/:name" },
      input: { source: "params", path: "name" },
    });
    // benign requests pass
    expect(await (await fetch(`${url}/raw/ok.txt`)).text()).toBe("public");
    setMode(agent, "monitor");
  });

  it("records Fastify as the framework", () => {
    expect(agent.status().libraries).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "fastify" })]),
    );
  });

  it("fails open: an internal error in the hook never breaks the request", async () => {
    const before = agent.counters.internalErrors;
    const spy = vi.spyOn(agent, "enabled", "get").mockImplementation(() => {
      throw new Error("boom");
    });
    try {
      expect(await (await fetch(`${url}/raw/ok.txt`)).text()).toBe("public");
    } finally {
      spy.mockRestore();
    }
    expect(agent.counters.internalErrors).toBeGreaterThan(before);
  });
});
