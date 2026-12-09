import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { platformWaitUntil } from "../src/sources/next.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const { agent, events } = installForTest();
let url = "";
let server: ReturnType<typeof createServer>;

/** An App Router style handler: web Request in, body via request.json()/formData(). */
async function handler(request: Request): Promise<Response> {
  const isForm = request.headers.get("content-type")?.includes("form") ?? false;
  const name = isForm
    ? String((await request.formData()).get("name"))
    : ((await request.json()) as { name: string }).name;
  const data = await readFile(join("/srv/avatars", name)).catch(() => null);
  return new Response(data ? "ok" : "missing");
}

beforeAll(async () => {
  // like Next.js: the raw request stream becomes the web Request body, handler awaited
  server = createServer((req, res) => {
    const request = new Request(`http://localhost${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: Readable.toWeb(req) as ReadableStream,
      duplex: "half",
    } as RequestInit);
    void handler(request).then(async (r) => res.end(await r.text()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.close();
});

describe("web Request bodies (Next.js App Router, M6.1)", () => {
  it.each([
    ["json", "application/json", JSON.stringify({ name: "../../etc/passwd" })],
    ["formData", "application/x-www-form-urlencoded", "name=..%2F..%2Fetc%2Fpasswd"],
  ])("detects traversal from request.%s()", async (_k, type, body) => {
    setMode(agent, "monitor");
    events.length = 0;
    await fetch(`${url}/api/avatar`, { method: "POST", headers: { "content-type": type }, body });
    expect(events[0]).toMatchObject({
      detector: "path_traversal",
      input: { source: "body", path: "name" },
    });
  });

  it("outside a request context nothing is captured and bodies still work", async () => {
    expect(await new Request("http://x", { method: "POST", body: '{"a":1}' }).json()).toEqual({
      a: 1,
    });
  });

  it("uses the platform's waitUntil when a request context provides one", () => {
    expect(platformWaitUntil()).toBeNull();
    const calls: unknown[] = [];
    const key = Symbol.for("@next/request-context");
    (globalThis as Record<symbol, unknown>)[key] = {
      get: () => ({ waitUntil: (p: unknown) => calls.push(p) }),
    };
    try {
      platformWaitUntil()?.(Promise.resolve());
      expect(calls).toHaveLength(1);
    } finally {
      delete (globalThis as Record<symbol, unknown>)[key];
    }
  });

  it("fails open: an internal error while capturing never changes the body", async () => {
    const before = agent.counters.internalErrors;
    const spy = vi.spyOn(agent, "enabled", "get").mockImplementation(() => {
      throw new Error("boom");
    });
    try {
      const res = await fetch(`${url}/api/avatar`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "a.png" }),
      });
      expect(await res.text()).toBe("missing");
    } finally {
      spy.mockRestore();
    }
    expect(agent.counters.internalErrors).toBeGreaterThan(before);
  });
});
