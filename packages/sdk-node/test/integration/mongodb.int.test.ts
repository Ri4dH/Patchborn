import type { Request, Response } from "express";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { nosqlDetector } from "../../src/detectors/nosql.js";
import { isPatchbornBlockedError } from "../../src/errors.js";
import { listen } from "../helpers/express-server.js";
import { installForTest, requireCjs, setMode } from "../helpers/sdk.js";

// install before the driver loads (as --import would)
const { agent, events } = installForTest();
const express = requireCjs("express") as typeof import("express");
const { MongoClient } = requireCjs("mongodb") as typeof import("mongodb");

let mongo: StartedTestContainer;
let client: import("mongodb").MongoClient;
let server: { url: string; close: () => Promise<void> };

beforeAll(async () => {
  mongo = await new GenericContainer("mongo:7.0")
    .withExposedPorts(27017)
    .withWaitStrategy(Wait.forLogMessage(/Waiting for connections/))
    .start();
  client = new MongoClient(`mongodb://${mongo.getHost()}:${mongo.getMappedPort(27017)}`);
  await client.connect();
  const users = client.db("app").collection("users");
  await users.insertMany([
    { username: "admin", password: "s3cret", role: "admin" },
    { username: "bob", password: "hunter2", role: "user" },
  ]);
  const app = express();
  app.set("query parser", "extended"); // qs: ?password[$ne]=x → { password: { $ne: "x" } }
  app.use(express.json());
  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: (e?: unknown) => void) =>
      fn(req, res).catch(next);
  app.post(
    "/login",
    wrap(async (req, res) => {
      const u = await users.findOne({ username: req.body.username, password: req.body.password });
      res.json({ ok: u !== null, user: u?.username ?? null });
    }),
  );
  app.get(
    "/users",
    wrap(async (req, res) => {
      res.json((await users.find({ username: req.query.name }).toArray()).map((u) => u.username));
    }),
  );
  app.post(
    "/profile",
    wrap(async (req, res) => {
      const r = await users.updateOne({ username: "bob" }, req.body.update);
      res.json({ modified: r.modifiedCount });
    }),
  );
  app.use((err: unknown, _req: Request, res: Response, _next: unknown) => {
    res.status(isPatchbornBlockedError(err) ? 403 : 500).json({ error: String(err) });
  });
  server = await listen(app);
}, 180_000);
afterAll(async () => {
  await server?.close();
  await client?.close();
  await mongo?.stop();
});

const post = (path: string, body: unknown) =>
  fetch(`${server.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("MongoDB sink (M6.3, real mongod 7)", () => {
  it("benign queries work in block mode", async () => {
    setMode(agent, "block");
    expect(await (await post("/login", { username: "bob", password: "hunter2" })).json()).toEqual({
      ok: true,
      user: "bob",
    });
    expect(await (await post("/login", { username: "bob", password: "wrong" })).json()).toEqual({
      ok: false,
      user: null,
    });
    expect(await (await fetch(`${server.url}/users?name=bob`)).json()).toEqual(["bob"]);
  });

  it("blocks the classic login bypass (findOne, promise)", async () => {
    events.length = 0;
    const res = await post("/login", { username: "admin", password: { $ne: null } });
    expect(res.status).toBe(403);
    expect(events[0]).toMatchObject({
      detector: "nosql_injection",
      decision: "blocked",
      reason: "NOSQL_OPERATOR",
      sink: "mongodb.Collection.findOne",
      input: { source: "body", path: "password" },
    });
  });

  it("blocks qs operator injection on find() (cursor, sync)", async () => {
    const res = await fetch(`${server.url}/users?name[$regex]=.*`);
    expect(res.status).toBe(403);
  });

  it("blocks update operator injection", async () => {
    const res = await post("/profile", { update: { $set: { role: "admin" } } });
    expect(res.status).toBe(403);
    expect((await client.db("app").collection("users").findOne({ username: "bob" }))?.role).toBe(
      "user",
    );
  });

  it("monitor mode reports and lets the query run", async () => {
    setMode(agent, "monitor");
    events.length = 0;
    expect(
      await (await post("/login", { username: "admin", password: { $ne: null } })).json(),
    ).toEqual({ ok: true, user: "admin" });
    expect(events[0]).toMatchObject({ decision: "detected", input: { path: "password" } });
  });

  it("fails open: a throwing detector lets the original query run", async () => {
    setMode(agent, "block");
    const before = agent.counters.internalErrors;
    const spy = vi.spyOn(nosqlDetector, "check").mockImplementation(() => {
      throw new Error("detector bug");
    });
    try {
      // the bypass goes through: fail open means the original call runs unchanged
      expect(
        await (await post("/login", { username: "admin", password: { $ne: null } })).json(),
      ).toEqual({ ok: true, user: "admin" });
    } finally {
      spy.mockRestore();
    }
    expect(agent.counters.internalErrors).toBeGreaterThan(before);
    setMode(agent, "monitor");
  });
});
