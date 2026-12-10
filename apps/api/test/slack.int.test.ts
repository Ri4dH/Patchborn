import { randomBytes } from "node:crypto";
import {
  appendEvents,
  getIncident,
  getSlackInstallation,
  incidentTimeline,
  setOrgBilling,
  withOrg,
} from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { ACTIONS, decryptSecret, FakeSlackApi, signSlackRequest } from "@patchborn/slack";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import type { SessionResolver } from "../src/auth.js";
import { signState } from "../src/signed-state.js";
import { generateSigningKey, LocalKeySigner } from "../src/signing.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

const ORIGIN = "https://app.example.test";
const SIGNING = "slack-signing-secret";
const STATE = "slack-state-secret-slack-state-secret";
const TOKEN_KEY = randomBytes(32).toString("base64");
let t: TestDb;
let app: FastifyInstance;
let A: Tenant;
const slackApi = new FakeSlackApi();
const sessions: Record<string, { userId: string; email: string; sessionCreatedAt: Date }> = {};
const fake: SessionResolver = {
  resolve: async (h) => sessions[String(h["x-test-session"])] ?? null,
};
const incId = "inc_slacktest00000000000000001";

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  sessions.a = { userId: A.userId, email: "a@example.test", sessionCreatedAt: new Date() };
  await withOrg(t.db, A, (tx) =>
    appendEvents(tx, {
      orgId: A.orgId,
      streamType: "incident",
      streamId: incId,
      expectedVersion: 0,
      actor: "system",
      events: [
        {
          type: "IncidentOpened",
          payload: {
            appId: A.appId,
            environmentId: A.environmentId,
            fingerprint: "e".repeat(32),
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
  ({ app } = buildApi({
    db: t.db,
    jobs: new InMemoryJobQueue(),
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt", billingEnabled: true },
    dashboard: { sessions: fake, origin: ORIGIN },
    slack: {
      api: slackApi,
      clientId: "cid",
      signingSecret: SIGNING,
      tokenKey: TOKEN_KEY,
      stateSecret: STATE,
      redirectUri: "https://api.example.test/slack/oauth/callback",
    },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const as = { "x-test-session": "a", origin: ORIGIN };
function interact(actionId: string, user = "U1", team = "T123", sig?: string) {
  const payload = JSON.stringify({
    type: "block_actions",
    team: { id: team },
    user: { id: user },
    response_url: "https://hooks.slack.com/actions/T123/1/abc",
    actions: [{ action_id: actionId, value: incId }],
  });
  const body = new URLSearchParams({ payload }).toString();
  const ts = Math.floor(Date.now() / 1000);
  return app.inject({
    method: "POST",
    url: "/webhooks/slack/interactions",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": String(ts),
      "x-slack-signature": sig ?? signSlackRequest(body, SIGNING, ts),
    },
    payload: body,
  });
}
const settle = () => new Promise((r) => setTimeout(r, 300)); // actions run after the 200

describe("Slack app (M6.6)", () => {
  it("installs on the Team plan only and stores the bot token encrypted", async () => {
    expect(
      (await app.inject({ method: "GET", url: "/api/slack/install-url", headers: as })).statusCode,
    ).toBe(402);
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "team" }));
    const url = (
      await app.inject({ method: "GET", url: "/api/slack/install-url", headers: as })
    ).json() as { url: string };
    expect(url.url).toMatch(
      /^https:\/\/slack\.com\/oauth\/v2\/authorize\?client_id=cid&scope=chat%3Awrite%2Cincoming-webhook&state=/,
    );
    const state = new URL(url.url).searchParams.get("state") as string;
    const cb = await app.inject({
      method: "GET",
      url: `/slack/oauth/callback?code=abc&state=${encodeURIComponent(state)}`,
    });
    expect(cb.statusCode).toBe(302);
    const inst = await withOrg(t.db, A, (tx) => getSlackInstallation(tx, A.orgId));
    expect(inst).toMatchObject({ teamId: "T123", channelId: "C123" });
    expect(inst?.botTokenEnc).not.toContain("xoxb");
    expect(decryptSecret(inst?.botTokenEnc as string, TOKEN_KEY)).toBe("xoxb-fake-token");
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/slack/oauth/callback?code=abc&state=forged-state-value",
        })
      ).statusCode,
    ).toBe(403);
  });

  it("rejects unsigned interactions", async () => {
    expect((await interact(ACTIONS.ignore, "U1", "T123", "v0=" + "0".repeat(64))).statusCode).toBe(
      403,
    );
  });

  it("an unlinked Slack user gets a link; after linking, ignore acts as that user", async () => {
    expect((await interact(ACTIONS.ignore)).statusCode).toBe(200);
    await settle();
    const reply = slackApi.responses.at(-1)?.body.text ?? "";
    expect(reply).toMatch(/Link your Slack account/);
    const token = decodeURIComponent(/\?t=([^ ]+)/.exec(reply)?.[1] ?? "");
    expect((await withOrg(t.db, A, (tx) => getIncident(tx, incId))).status).toBe("open"); // nothing happened yet
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/slack/link",
          headers: as,
          payload: { token },
        })
      ).json(),
    ).toEqual({ linked: true });

    await interact(ACTIONS.ignore);
    await settle();
    expect(slackApi.responses.at(-1)?.body.text).toMatch(/Marked as not an attack/);
    expect((await withOrg(t.db, A, (tx) => getIncident(tx, incId))).status).toBe("ignored");
    const timeline = await withOrg(t.db, A, (tx) => incidentTimeline(tx, incId));
    expect(timeline.find((e) => e.type === "IncidentIgnored")?.actor).toBe(`user:${A.userId}`);
  });

  it("retry fix from Slack still needs consent and a startable incident", async () => {
    await interact(ACTIONS.retryFix);
    await settle();
    expect(slackApi.responses.at(-1)?.body.text).toMatch(/Anthropic/);
  });

  it("a link token for another org is refused; unknown workspaces are ignored", async () => {
    const B = await seedTenant(t.db, "beta");
    sessions.b = { userId: B.userId, email: "b@example.test", sessionCreatedAt: new Date() };
    const foreign = signState(STATE, { teamId: "T123", slackUserId: "U9", orgId: A.orgId }, 60_000);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/slack/link",
          headers: { "x-test-session": "b", origin: ORIGIN },
          payload: { token: foreign },
        })
      ).statusCode,
    ).toBe(403);
    const before = slackApi.responses.length;
    await interact(ACTIONS.ignore, "U1", "T_OTHER");
    await settle();
    expect(slackApi.responses.length).toBe(before);
  });
});
