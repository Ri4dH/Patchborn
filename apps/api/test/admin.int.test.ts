import { system, withSystem } from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import type { SessionResolver, SessionUser } from "../src/auth.js";
import { generateSigningKey, LocalKeySigner } from "../src/signing.js";
import { startTestDb, type TestDb } from "./helpers.js";

const ORIGIN = "https://app.example.test";
let t: TestDb;
let app: FastifyInstance;
let clock = Date.parse("2026-12-08T12:00:00Z");
const sessions: Record<string, SessionUser> = {
  admin: {
    userId: "usr_admin",
    email: "founder@example.test",
    sessionCreatedAt: new Date(clock - 60_000),
  },
  stale: {
    userId: "usr_admin",
    email: "founder@example.test",
    sessionCreatedAt: new Date(clock - 3_600_000),
  },
  user: { userId: "usr_someone", email: "x@example.test", sessionCreatedAt: new Date(clock) },
};
const fake: SessionResolver = {
  resolve: async (h) => sessions[String(h["x-test-session"])] ?? null,
};

beforeAll(async () => {
  t = await startTestDb();
  ({ app } = buildApi({
    db: t.db,
    jobs: new InMemoryJobQueue(),
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt" },
    now: () => clock,
    dashboard: { sessions: fake, origin: ORIGIN, platformAdmins: ["usr_admin"] },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const post = (session: string, payload: Record<string, unknown>, origin = ORIGIN) =>
  app.inject({
    method: "POST",
    url: "/api/admin/kill-switch",
    headers: { "x-test-session": session, origin },
    payload,
  });

describe("global kill switch admin endpoint (M3.8)", () => {
  it("is refused to non-admins, stale sessions and other origins", async () => {
    expect((await post("user", { enabled: true, reason: "test" })).statusCode).toBe(403);
    expect((await post("stale", { enabled: true, reason: "test" })).json()).toMatchObject({
      error: { code: "forbidden", message: expect.stringMatching(/sign in again/) },
    });
    expect(
      (await post("admin", { enabled: true, reason: "test" }, "https://evil.test")).statusCode,
    ).toBe(403);
    expect((await post("nobody", { enabled: true, reason: "test" })).statusCode).toBe(401);
    expect(await withSystem(t.db, (tx) => system.getGlobalKillSwitch(tx))).toBe(false);
  });

  it("switches on with a reason and is audited", async () => {
    expect((await post("admin", { enabled: true, reason: "" })).statusCode).toBe(422);
    expect((await post("admin", { enabled: true, reason: "SDK 0.1.1 crash loop" })).json()).toEqual(
      { enabled: true },
    );
    const status = (
      await app.inject({
        method: "GET",
        url: "/api/admin/kill-switch",
        headers: { "x-test-session": "admin" },
      })
    ).json() as {
      enabled: boolean;
      audit: { actor: string; action: string; payload: { reason: string } }[];
    };
    expect(status.enabled).toBe(true);
    expect(status.audit[0]).toMatchObject({
      actor: "user:usr_admin",
      action: "kill_switch.on",
      payload: { reason: "SDK 0.1.1 crash loop" },
    });
    expect((await post("admin", { enabled: false, reason: "fixed in 0.1.2" })).json()).toEqual({
      enabled: false,
    });
    clock += 1;
  });
});
