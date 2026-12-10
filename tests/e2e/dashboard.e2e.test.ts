import { type ChildProcess, spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  BetterAuthSessions,
  buildApi,
  createAuth,
  generateSigningKey,
  LocalKeySigner,
} from "@patchborn/api";
import { appendEvents, createDb, listEnvironments, runMigrations, withOrg } from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eventually } from "./support/cloud.ts";

const DASHBOARD_DIR = fileURLToPath(new URL("../../apps/dashboard/", import.meta.url));
const PORT = 3417;
const ORIGIN = `http://127.0.0.1:${PORT}`;

let pgC: StartedPostgreSqlContainer;
let api: ReturnType<typeof buildApi>["app"];
let next: ChildProcess;
let closeDb: () => Promise<void>;
let cookie = "";
let rawSetCookies: string[] = [];
let appId = "";
const incidentId = "inc_dashboarde2e0000000000001";

beforeAll(async () => {
  pgC = await new PostgreSqlContainer("postgres:16-alpine").start();
  await runMigrations(pgC.getConnectionUri());
  const { db, pool } = createDb(pgC.getConnectionUri());
  closeDb = () => pool.end();
  const auth = createAuth({
    db,
    secret: "dashboard-e2e-secret-dashboard-e2e-00",
    baseURL: ORIGIN,
    github: null,
    allowPassword: true,
  });
  ({ app: api } = buildApi({
    db,
    jobs: new InMemoryJobQueue(),
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "x".repeat(32) },
    dashboard: { sessions: new BetterAuthSessions(auth), origin: ORIGIN, auth },
  }));
  await api.listen({ host: "127.0.0.1", port: 0 });
  const apiUrl = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;

  next = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
    {
      cwd: DASHBOARD_DIR,
      env: { ...process.env, API_URL: apiUrl, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: "ignore",
    },
  );
  await eventually(async () => (await fetch(`${ORIGIN}/login`).catch(() => null))?.ok, 30_000);

  // sign up through the dashboard's /api proxy, like a browser
  const res = await fetch(`${ORIGIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({
      email: "dana@example.test",
      password: "correct horse battery staple",
      name: "Dana",
    }),
  });
  if (res.status !== 200) throw new Error(`sign-up via proxy: ${res.status} ${await res.text()}`);
  rawSetCookies = res.headers.getSetCookie();
  cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const created = await fetch(`${ORIGIN}/api/apps`, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ name: "shop" }),
  });
  appId = ((await created.json()) as { app: { id: string } }).app.id;
  const me = (await (await fetch(`${ORIGIN}/api/me`, { headers: { cookie } })).json()) as {
    currentOrgId: string;
    user: { id: string };
  };
  const scope = { orgId: me.currentOrgId, userId: me.user.id };
  const env = (await withOrg(db, scope, (tx) => listEnvironments(tx, appId)))[0] as { id: string };
  await withOrg(db, scope, (tx) =>
    appendEvents(tx, {
      orgId: scope.orgId,
      streamType: "incident",
      streamId: incidentId,
      expectedVersion: 0,
      actor: "system",
      events: [
        {
          type: "IncidentOpened",
          payload: {
            appId,
            environmentId: env.id,
            fingerprint: "abababababababababababababababab",
            detector: "sql_injection",
            severity: "critical",
            route: "GET /api/users",
            sink: "pg.Client.query",
            appFrame: { file: "src/routes/users.ts", line: 42, column: 3, function: "getUsers" },
            origin: "production",
            firstDetectionId: "det_1",
          },
        },
        {
          type: "DetectionRecorded",
          payload: {
            count: 3,
            blocked: 2,
            lastSeen: new Date().toISOString(),
            sampleDetectionIds: ["det_1"],
          },
        },
      ],
    }),
  );
}, 240_000);

afterAll(async () => {
  next?.kill("SIGTERM");
  await api?.close();
  await closeDb?.();
  await pgC?.stop();
});

const page = async (path: string) => {
  const res = await fetch(`${ORIGIN}${path}`, { headers: { cookie }, redirect: "manual" });
  return { status: res.status, html: await res.text(), headers: res.headers };
};

describe("dashboard pages (M3.6)", () => {
  it("redirects to login without a session and sets security headers", async () => {
    const res = await fetch(`${ORIGIN}/apps`, { redirect: "manual" });
    expect([307, 308, 303]).toContain(res.status);
    expect(res.headers.get("location")).toContain("/login");
    const login = await fetch(`${ORIGIN}/login`);
    const csp = login.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(login.headers.get("strict-transport-security")).toContain("max-age");
    // M5.6: nonce-based script policy; every script Next renders carries this request's nonce
    expect(csp).not.toContain("unsafe-inline");
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    const html = await login.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
    const again = await fetch(`${ORIGIN}/login`);
    expect(again.headers.get("content-security-policy")).not.toContain(`'nonce-${nonce}'`);
    // API responses through the proxy never render as pages
    expect((await fetch(`${ORIGIN}/api/me`)).headers.get("content-security-policy")).toContain(
      "default-src 'none'",
    );
    const sec = await fetch(`${ORIGIN}/.well-known/security.txt`);
    expect(await sec.text()).toMatch(/^Contact: mailto:security@/);
  });

  it("session cookies are HttpOnly and SameSite=Lax (docs/09)", () => {
    const session = rawSetCookies.find((c) => /session_token=/.test(c));
    expect(session).toBeDefined();
    expect(session).toMatch(/;\s*HttpOnly/i);
    expect(session).toMatch(/;\s*SameSite=Lax/i);
  });

  it("landing page for visitors, apps for signed-in users (M5.7)", async () => {
    const visitor = await fetch(`${ORIGIN}/`, { redirect: "manual" });
    expect(visitor.status).toBe(200);
    const html = await visitor.text();
    expect(html).toContain("Sign in");
    expect(html).toContain("open-source project"); // no plan tiers (ADR-0033)
    expect(html).not.toContain("per month");
    const member = await fetch(`${ORIGIN}/`, { headers: { cookie }, redirect: "manual" });
    expect(member.headers.get("location")).toContain("/apps");
  });

  it("docs are public: no session needed (M5.4)", async () => {
    const index = await fetch(`${ORIGIN}/docs`, { redirect: "manual" });
    expect(index.status).toBe(200);
    const privacy = await fetch(`${ORIGIN}/docs/privacy`, { redirect: "manual" });
    expect(privacy.status).toBe(200);
    const html = await privacy.text();
    expect(html).toContain("never merge or deploy code");
    expect(html).toContain("Third-party services");
    expect((await fetch(`${ORIGIN}/docs/nope`, { redirect: "manual" })).status).toBe(404);
  });

  it("apps list, overview and setup render for the signed-in user", async () => {
    expect((await page("/apps")).html).toContain("shop");
    const overview = await page(`/apps/${appId}`);
    expect(overview.html).toContain("Waiting for the first heartbeat");
    expect(overview.html).toContain("Open incidents");
    const setup = await page(`/apps/${appId}/setup`);
    expect(setup.html).toContain("npm install @patchborn/node"); // brand-check: allow (rendered package name)
    expect(setup.html).toContain("Create token");
  });

  it("incidents list and detail explain the attack in plain language", async () => {
    const list = await page(`/apps/${appId}/incidents`);
    expect(list.html).toContain("SQL injection");
    expect(list.html).toContain("src/routes/users.ts:42");
    const detail = await page(`/incidents/${incidentId}`);
    expect(detail.html).toContain("Someone tried to make your database run extra commands");
    expect(detail.html).toContain("GET /api/users");
    expect(detail.html).toContain("Patchborn blocked it.");
    expect(detail.html).toContain("Attacks recorded");
  });
});
