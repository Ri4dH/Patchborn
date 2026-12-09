import { InMemoryJobQueue } from "@patchborn/jobs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import { BetterAuthSessions, createAuth } from "../src/auth.js";
import { generateSigningKey, LocalKeySigner } from "../src/signing.js";
import { startTestDb, type TestDb } from "./helpers.js";

const ORIGIN = "http://localhost:3000";
let t: TestDb;
let app: FastifyInstance;
let jobs: InMemoryJobQueue;

beforeAll(async () => {
  t = await startTestDb();
  jobs = new InMemoryJobQueue();
  const auth = createAuth({
    db: t.db,
    secret: "test-secret-test-secret-test-secret-00",
    baseURL: ORIGIN,
    github: null,
    allowPassword: true,
  });
  ({ app } = buildApi({
    db: t.db,
    jobs,
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt" },
    dashboard: { sessions: new BetterAuthSessions(auth), origin: ORIGIN, auth },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

async function signUp(email: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    payload: { email, password: "correct horse battery staple", name: email.split("@")[0] },
  });
  expect(res.statusCode, res.body).toBe(200);
  const cookie = ([] as string[])
    .concat(res.headers["set-cookie"] ?? [])
    .map((c) => c.split(";")[0])
    .join("; ");
  expect(cookie).toContain("session_token");
  return cookie;
}

const as = (cookie: string, extra: Record<string, string> = {}) => ({
  cookie,
  origin: ORIGIN,
  ...extra,
});

describe("sign-up → app → token (M3.5)", () => {
  let cookie: string;
  let appId: string;
  let envId: string;

  it("sign-up creates a personal org; the whole flow to a working token takes well under 2 minutes", async () => {
    const t0 = Date.now();
    cookie = await signUp("dana@example.test");
    const me = (
      await app.inject({ method: "GET", url: "/api/me", headers: as(cookie) })
    ).json() as { orgs: { id: string; role: string }[] };
    expect(me.orgs).toEqual([expect.objectContaining({ role: "owner" })]);

    const created = await app.inject({
      method: "POST",
      url: "/api/apps",
      headers: as(cookie),
      payload: { name: "shop", environments: ["production", "staging"] },
    });
    expect(created.statusCode).toBe(201);
    const body = created.json() as {
      app: { id: string };
      environments: { id: string; name: string }[];
    };
    appId = body.app.id;
    envId = body.environments.find((e) => e.name === "production")?.id as string;

    const tok = await app.inject({
      method: "POST",
      url: `/api/apps/${appId}/environments/${envId}/tokens`,
      headers: as(cookie),
      payload: {},
    });
    expect(tok.statusCode).toBe(201);
    expect(tok.headers["cache-control"]).toBe("no-store");
    const { token } = tok.json() as { token: string };

    const hb = await app.inject({
      method: "POST",
      url: "/v1/sdk/heartbeat",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        instanceId: "ins_q",
        sdkVersion: "0.1.0",
        nodeVersion: "v24",
        framework: [],
        libraries: [],
        gitSha: "unknown",
        hostnameHash: "0123456789abcdef",
        configVersion: null,
        mode: {
          sql_injection: "monitor",
          shell_injection: "monitor",
          path_traversal: "monitor",
          ssrf: "monitor",
        },
        uptimeSec: 1,
        counters: {
          requests: 0,
          sinkCalls: 0,
          detections: 0,
          blocks: 0,
          internalErrors: 0,
          droppedEvents: 0,
          configSignatureErrors: 0,
          p99InspectMicros: 0,
        },
      },
    });
    expect(hb.statusCode).toBe(200);
    expect(Date.now() - t0).toBeLessThan(120_000);

    const listed = (
      await app.inject({
        method: "GET",
        url: `/api/apps/${appId}/environments/${envId}/tokens`,
        headers: as(cookie),
      })
    ).json() as { tokens: Record<string, unknown>[] };
    expect(listed.tokens).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(token);
    expect(listed.tokens[0]).not.toHaveProperty("hash");
    const instances = (
      await app.inject({ method: "GET", url: `/api/apps/${appId}/instances`, headers: as(cookie) })
    ).json() as { instances: unknown[] };
    expect(instances.instances).toHaveLength(1);
  });

  it("settings update bumps the config version and is validated", async () => {
    const ok = await app.inject({
      method: "PATCH",
      url: `/api/apps/${appId}`,
      headers: as(cookie),
      payload: {
        settings: {
          modes: {
            sql_injection: "block",
            shell_injection: "block",
            path_traversal: "monitor",
            ssrf: "monitor",
          },
        },
      },
    });
    expect(ok.statusCode).toBe(200);
    const bad = await app.inject({
      method: "PATCH",
      url: `/api/apps/${appId}`,
      headers: as(cookie),
      payload: { settings: { sampleRate: 7 } },
    });
    expect(bad.statusCode).toBe(422);
    const detail = (
      await app.inject({ method: "GET", url: `/api/apps/${appId}`, headers: as(cookie) })
    ).json() as {
      environments: { configVersion: number }[];
      settings: { modes: { sql_injection: string } };
    };
    expect(detail.settings.modes.sql_injection).toBe("block");
    expect(detail.environments.every((e) => e.configVersion >= 2)).toBe(true);
  });

  it("requires a session (401) and the dashboard origin for mutations (CSRF, 403)", async () => {
    expect((await app.inject({ method: "GET", url: "/api/apps" })).statusCode).toBe(401);
    const csrf = await app.inject({
      method: "POST",
      url: "/api/apps",
      headers: { cookie, origin: "https://evil.test" },
      payload: { name: "x" },
    });
    expect(csrf.statusCode).toBe(403);
  });

  it("another user cannot see or touch this org's data", async () => {
    const other = await signUp("mallory@example.test");
    expect(
      (
        (await app.inject({ method: "GET", url: "/api/apps", headers: as(other) })).json() as {
          apps: unknown[];
        }
      ).apps,
    ).toEqual([]);
    expect(
      (await app.inject({ method: "GET", url: `/api/apps/${appId}`, headers: as(other) }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/apps/${appId}/environments/${envId}/tokens`,
          headers: as(other),
          payload: {},
        })
      ).statusCode,
    ).toBe(404);
    const me = (
      await app.inject({ method: "GET", url: "/api/me", headers: as(cookie) })
    ).json() as { currentOrgId: string };
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/apps",
          headers: as(other, { "x-org-id": me.currentOrgId }),
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe("incident actions", () => {
  it("lists incidents, toggles the virtual patch, triggers a fix and ignores (lifting the patch)", async () => {
    const { appendEvents, listEnvironments, withOrg } = await import("@patchborn/db");
    const cookie = await signUp("sam@example.test");
    const me = (
      await app.inject({ method: "GET", url: "/api/me", headers: as(cookie) })
    ).json() as { currentOrgId: string; user: { id: string } };
    const created = (
      await app.inject({
        method: "POST",
        url: "/api/apps",
        headers: as(cookie),
        payload: { name: "api" },
      })
    ).json() as { app: { id: string } };
    const appId = created.app.id;
    const scope = { orgId: me.currentOrgId, userId: me.user.id };
    const env = (await withOrg(t.db, scope, (tx) => listEnvironments(tx, appId)))[0] as {
      id: string;
    };
    const incId = "inc_dashboardtest0000000000001";
    await withOrg(t.db, scope, (tx) =>
      appendEvents(tx, {
        orgId: scope.orgId,
        streamType: "incident",
        streamId: incId,
        expectedVersion: 0,
        actor: "system",
        events: [
          {
            type: "IncidentOpened",
            payload: {
              appId,
              environmentId: env.id,
              fingerprint: "ffffffffffffffffffffffffffffffff",
              detector: "sql_injection",
              severity: "critical",
              route: "GET /users",
              sink: "pg.Client.query",
              appFrame: null,
              origin: "production",
              firstDetectionId: "det_1",
            },
          },
        ],
      }),
    );
    const list = (
      await app.inject({
        method: "GET",
        url: `/api/apps/${appId}/incidents?status=open`,
        headers: as(cookie),
      })
    ).json() as { incidents: { id: string }[] };
    expect(list.incidents.map((i) => i.id)).toEqual([incId]);

    const on = await app.inject({
      method: "POST",
      url: `/api/incidents/${incId}/virtual-patch`,
      headers: as(cookie),
      payload: { active: true },
    });
    expect((on.json() as { virtualPatch: { status: string } }).virtualPatch.status).toBe("active");

    const fix = () =>
      app.inject({
        method: "POST",
        url: `/api/incidents/${incId}/fix`,
        headers: as(cookie),
        payload: {},
      });
    // no code goes to the fix agent before an admin consents (M5.5)
    const refused = await fix();
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      error: { code: "state_conflict", message: expect.stringMatching(/Anthropic/) },
    });
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/apps/${appId}`,
          headers: as(cookie),
          payload: { settings: { autoFix: true }, autoFixConsent: true },
        })
      ).statusCode,
    ).toBe(200);
    expect((await fix()).statusCode).toBe(202);
    expect(
      jobs.jobs.some((j) => j.queue === "fix.start" && (j.data as { manual: boolean }).manual),
    ).toBe(true);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/incidents/${incId}/ignore`,
          headers: as(cookie),
          payload: { reason: "" },
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/incidents/${incId}/ignore`,
          headers: as(cookie),
          payload: { reason: "load test" },
        })
      ).statusCode,
    ).toBe(200);
    const detail = (
      await app.inject({ method: "GET", url: `/api/incidents/${incId}`, headers: as(cookie) })
    ).json() as {
      incident: { status: string; ignoredReason: string };
      virtualPatch: { status: string };
      timeline: { type: string; actor: string }[];
    };
    expect(detail.incident).toMatchObject({ status: "ignored", ignoredReason: "load test" });
    expect((detail as unknown as { suggestion: unknown }).suggestion).toBeNull();
    // an ignored incident cannot start a fix (M4.10)
    const late = await app.inject({
      method: "POST",
      url: `/api/incidents/${incId}/fix`,
      headers: as(cookie),
      payload: {},
    });
    expect(late.statusCode).toBe(409);
    expect(detail.virtualPatch.status).toBe("lifted");
    expect(detail.timeline.map((e) => e.type)).toEqual([
      "IncidentOpened",
      "VirtualPatchActivated",
      "IncidentIgnored",
      "VirtualPatchLifted",
    ]);
    expect(detail.timeline.find((e) => e.type === "IncidentIgnored")?.actor).toBe(
      `user:${me.user.id}`,
    );
  });
});
