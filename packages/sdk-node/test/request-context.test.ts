import { setTimeout as sleep } from "node:timers/promises";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { routeInfo } from "../src/context/route.js";
import { getInputs } from "../src/inputs/index.js";
import { install } from "../src/install.js";
import { getState } from "../src/state.js";
import { listen } from "./helpers/express-server.js";

/** Simulates a driver: the callback runs after real async I/O hops. */
function fakeDbQuery<T>(fn: () => T): Promise<T> {
  return new Promise((resolve) => {
    setImmediate(() => {
      void sleep(2).then(() => process.nextTick(() => resolve(fn())));
    });
  });
}

describe("request context (M1.2)", () => {
  let server: { url: string; close: () => Promise<void> };

  beforeAll(async () => {
    install();
    const app = express();
    app.use(express.json());
    const router = express.Router();
    router.get("/users/:id", async (req, res) => {
      await sleep(1);
      const seen = await fakeDbQuery(() => {
        const ctx = getState().als.getStore();
        return {
          sameRequest: ctx?.req === req,
          route: ctx ? routeInfo(ctx.req) : null,
          inputs: ctx ? getInputs(ctx) : [],
        };
      });
      res.json(seen);
    });
    app.use("/api", router);
    app.get("/outside", (_req, res) => {
      res.json({ hasContext: getState().als.getStore() !== undefined });
    });
    server = await listen(app);
  });

  afterAll(async () => {
    await server.close();
  });

  it("is available inside an async DB call in an Express handler", async () => {
    const res = await fetch(`${server.url}/api/users/42?sort=name`, {
      headers: { "user-agent": "agent-x" },
    });
    const body = (await res.json()) as {
      sameRequest: boolean;
      route: unknown;
      inputs: { source: string; path: string; value: string }[];
    };
    expect(body.sameRequest).toBe(true);
    expect(body.route).toEqual({
      method: "GET",
      template: "/api/users/:id",
      path: "/api/users/42",
    });
    expect(body.inputs).toEqual(
      expect.arrayContaining([
        { source: "query", path: "sort", value: "name" },
        { source: "params", path: "id", value: "42" },
        { source: "headers", path: "user-agent", value: "agent-x" },
      ]),
    );
  });

  it("keeps concurrent requests isolated", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => String(i));
    const results = await Promise.all(
      ids.map(async (id) => {
        const r = await fetch(`${server.url}/api/users/${id}`);
        return (await r.json()) as {
          inputs: { path: string; value: string }[];
          sameRequest: boolean;
        };
      }),
    );
    results.forEach((r, i) => {
      expect(r.sameRequest).toBe(true);
      expect(r.inputs.find((x) => x.path === "id")?.value).toBe(ids[i]);
    });
  });

  it("has no context outside requests and counts requests", () => {
    expect(getState().als.getStore()).toBeUndefined();
    expect(getState().agent?.counters.requests).toBeGreaterThanOrEqual(26);
  });
});
