import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getAppSettings,
  listApps,
  listMyMemberships,
  schema,
  withOrg,
  withSystem,
  withUser,
} from "@patchborn/db";
import { DEMO_LOGIN } from "@patchborn/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth.js";
import { bootstrapDemo, demoEnvDefaults } from "../src/demo.js";
import { loadApiEnv } from "../src/env.js";
import { startTestDb, type TestDb } from "./helpers.js";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb();
}, 120_000);
afterAll(async () => {
  await t?.stop();
});

describe("demo mode (ADR-0033)", () => {
  it("generates the secrets a demo needs and allows password sign-in", () => {
    const env: NodeJS.ProcessEnv = {
      DEMO_MODE: "true",
      NODE_ENV: "production",
      DATABASE_URL: "postgres://x@y/z",
      DASHBOARD_ORIGIN: "http://localhost:3000",
    };
    const { publicKeyBase64 } = demoEnvDefaults(env);
    expect(publicKeyBase64).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    const parsed = loadApiEnv(env);
    expect(parsed.DEMO_MODE).toBe(true);
    expect(parsed.AUTH_ALLOW_PASSWORD).toBe(true);
    expect(parsed.BILLING_ENABLED).toBe(false);
  });

  it("does nothing outside demo mode", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(demoEnvDefaults(env).publicKeyBase64).toBeNull();
    expect(env).toEqual({});
  });

  it("creates the demo user, app, block-mode settings, consent and a token; idempotent", async () => {
    const auth = createAuth({
      db: t.db,
      secret: "test-secret-test-secret-test-secret-00",
      baseURL: "http://localhost:3000",
      github: null,
      allowPassword: true,
    });
    const dir = mkdtempSync(join(tmpdir(), "pb-demo-"));
    await bootstrapDemo(t.db, auth, dir, { kid: "demo", base64: "AAAA" });
    const first = readFileSync(join(dir, "sdk-token"), "utf8");
    await bootstrapDemo(t.db, auth, dir, { kid: "demo", base64: "AAAA" });
    expect(readFileSync(join(dir, "config-public-key"), "utf8")).toBe("demo:AAAA");
    expect(readFileSync(join(dir, "sdk-token"), "utf8")).toMatch(/^pb_test_/); // brand-check: allow
    expect(readFileSync(join(dir, "sdk-token"), "utf8")).not.toBe(first);

    const [user] = await withSystem(t.db, (tx) =>
      tx.select().from(schema.users).where(eq(schema.users.email, DEMO_LOGIN.email)),
    );
    const [m] = await withUser(t.db, user?.id as string, (tx) =>
      listMyMemberships(tx, user?.id as string),
    );
    const scope = { orgId: m?.orgId as string, userId: user?.id as string };
    const apps = await withOrg(t.db, scope, (tx) => listApps(tx));
    expect(apps.map((a) => a.name)).toEqual(["vulnerable-express"]);
    const settings = await withOrg(t.db, scope, (tx) => getAppSettings(tx, apps[0]?.id as string));
    expect(settings.autoFix).toBe(true);
    expect(settings.maxConcurrentFixes).toBe(5);
    expect(settings.autoFixConsent).not.toBeNull();
    expect(settings.modes).toMatchObject({
      sql_injection: "block",
      shell_injection: "block",
      path_traversal: "block",
      ssrf: "block",
    });
  });
});
