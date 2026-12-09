import { createHmac } from "node:crypto";
import {
  appendEvents,
  getApp,
  getIncident,
  linkRepository,
  schema,
  setOnboardingPr,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { FakeGitHubApp } from "@patchborn/github";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../src/app.js";
import type { SessionResolver } from "../src/auth.js";
import { signState } from "../src/signed-state.js";
import { generateSigningKey, LocalKeySigner } from "../src/signing.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

const ORIGIN = "https://app.example.test";
const WEBHOOK_SECRET = "whsec-test-secret";
const STATE_SECRET = "state-secret-state-secret-state-0";
let t: TestDb;
let app: FastifyInstance;
let A: Tenant;
let B: Tenant;
const gh = new FakeGitHubApp();
const jobs = new InMemoryJobQueue();
const sessionsByHeader: Record<string, { userId: string; email: string; sessionCreatedAt: Date }> =
  {};
const fake: SessionResolver = {
  resolve: async (h) => sessionsByHeader[String(h["x-test-session"])] ?? null,
};

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
  B = await seedTenant(t.db, "beta");
  sessionsByHeader.a = { userId: A.userId, email: "a@example.test", sessionCreatedAt: new Date() };
  sessionsByHeader.b = { userId: B.userId, email: "b@example.test", sessionCreatedAt: new Date() };
  await withSystem(t.db, (tx) =>
    tx.insert(schema.accounts).values([
      {
        id: "acc_a",
        userId: A.userId,
        accountId: "1001",
        providerId: "github",
        accessToken: "gho_user_a",
      },
      {
        id: "acc_b",
        userId: B.userId,
        accountId: "1002",
        providerId: "github",
        accessToken: "gho_user_b",
      },
    ]),
  );
  gh.userInstallations.set("gho_user_a", [42]);
  gh.repos.set(42, [{ fullName: "acme/shop", defaultBranch: "main", private: true }]);
  gh.repos.set(43, [
    { fullName: "acme/a", defaultBranch: "main", private: true },
    { fullName: "acme/b", defaultBranch: "trunk", private: false },
  ]);
  gh.userInstallations.set("gho_user_a", [42, 43]);
  ({ app } = buildApi({
    db: t.db,
    jobs,
    signer: LocalKeySigner.fromPem("k1", generateSigningKey().privatePem),
    env: { ipSaltSecret: "salt" },
    dashboard: { sessions: fake, origin: ORIGIN },
    github: {
      app: gh,
      slug: "patchborn-test",
      webhookSecret: WEBHOOK_SECRET,
      stateSecret: STATE_SECRET,
    },
  }));
}, 180_000);
afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const as = (s: string) => ({ "x-test-session": s, origin: ORIGIN });
const callback = (s: string, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/api/github/install-callback", headers: as(s), payload });
const stateFor = (tn: Tenant, over: Record<string, unknown> = {}) =>
  signState(STATE_SECRET, { orgId: tn.orgId, userId: tn.userId, appId: tn.appId, ...over }, 60_000);

describe("GitHub App install flow (M4.1)", () => {
  it("issues an install URL with signed state", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/apps/${A.appId}/github/install-url`,
      headers: as("a"),
    });
    expect((res.json() as { url: string }).url).toMatch(
      /^https:\/\/github\.com\/apps\/patchborn-test\/installations\/new\?state=/,
    );
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/apps/${A.appId}/github/install-url`,
          headers: as("b"),
        })
      ).statusCode,
    ).toBe(404);
  });

  it("rejects an installation id the user cannot access (spoofed callback)", async () => {
    const res = await callback("b", { installationId: 42, state: stateFor(B) });
    expect(res.statusCode).toBe(403);
  });

  it("rejects tampered, expired or foreign state", async () => {
    const good = stateFor(A);
    expect((await callback("a", { installationId: 42, state: `${good}x` })).statusCode).toBe(403);
    expect(
      (
        await callback("a", {
          installationId: 42,
          state: signState(STATE_SECRET, { orgId: A.orgId, userId: A.userId, appId: A.appId }, -1),
        })
      ).statusCode,
    ).toBe(403);
    expect((await callback("a", { installationId: 42, state: stateFor(B) })).statusCode).toBe(403);
  });

  it("links the only repository of an installation", async () => {
    const res = await callback("a", { installationId: 42, state: stateFor(A) });
    expect(res.json()).toMatchObject({
      linked: true,
      app: { repoFullName: "acme/shop", defaultBranch: "main" },
    });
    const row = await withOrg(t.db, A, (tx) => getApp(tx, A.appId));
    expect(row.githubInstallationId).toBe(42);
  });

  it("asks to choose when several repositories are granted, and refuses outsiders", async () => {
    expect((await callback("a", { installationId: 43, state: stateFor(A) })).json()).toEqual({
      linked: false,
      repositories: ["acme/a", "acme/b"],
    });
    expect(
      (await callback("a", { installationId: 43, state: stateFor(A), repoFullName: "evil/repo" }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await callback("a", { installationId: 43, state: stateFor(A), repoFullName: "acme/b" })
      ).json(),
    ).toMatchObject({ linked: true, app: { repoFullName: "acme/b", defaultBranch: "trunk" } });
    await callback("a", { installationId: 42, state: stateFor(A) }); // back to acme/shop
  });
});

function delivery(event: string, payload: unknown, id: string, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify(payload);
  return app.inject({
    method: "POST",
    url: "/webhooks/github",
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      "x-github-delivery": id,
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
    payload: body,
  });
}

async function seedProposed(id: string, prNumber: number): Promise<void> {
  await withOrg(t.db, A, (tx) =>
    appendEvents(tx, {
      orgId: A.orgId,
      streamType: "incident",
      streamId: id,
      expectedVersion: 0,
      actor: "system",
      events: [
        {
          type: "IncidentOpened",
          payload: {
            appId: A.appId,
            environmentId: A.environmentId,
            fingerprint: id
              .slice(-32)
              .padStart(32, "0")
              .replace(/[^0-9a-f]/g, "a"),
            detector: "sql_injection",
            severity: "critical",
            route: null,
            sink: "pg.Client.query",
            appFrame: null,
            origin: "production",
            firstDetectionId: "det_1",
          },
        },
        { type: "FixAttemptStarted", payload: { fixAttemptId: `fix_${id}`, attemptNo: 1 } },
        {
          type: "PullRequestOpened",
          payload: {
            fixAttemptId: `fix_${id}`,
            prNumber,
            prUrl: `https://github.com/acme/shop/pull/${prNumber}`,
            branch: "patchborn/fix-x-1",
            headSha: "abcdef1",
          },
        },
      ],
    }),
  );
}
const prPayload = (n: number, merged: boolean) => ({
  action: "closed",
  pull_request: {
    number: n,
    merged,
    merge_commit_sha: merged ? "fedcba9" : null,
    head: { ref: "patchborn/fix-x-1" },
    base: { ref: "main" },
  },
  repository: { full_name: "acme/shop" },
});

describe("GitHub webhooks (M4.1)", () => {
  it("rejects a bad signature", async () => {
    expect((await delivery("pull_request", prPayload(1, true), "d-bad", "wrong")).statusCode).toBe(
      401,
    );
  });

  it("merged PR → fix_merged; duplicate delivery is ignored", async () => {
    await seedProposed("inc_webhookmerged000000000001", 101);
    expect((await delivery("pull_request", prPayload(101, true), "d-1")).statusCode).toBe(202);
    expect((await delivery("pull_request", prPayload(101, true), "d-1")).json()).toEqual({
      duplicate: true,
    });
    const inc = await withOrg(t.db, A, (tx) => getIncident(tx, "inc_webhookmerged000000000001"));
    expect(inc).toMatchObject({ status: "fix_merged", mergeCommitSha: "fedcba9" });
  });

  it("closed without merge → back to open with auto-fix paused", async () => {
    await seedProposed("inc_webhookclosed000000000001", 102);
    await delivery("pull_request", prPayload(102, false), "d-2");
    const inc = await withOrg(t.db, A, (tx) => getIncident(tx, "inc_webhookclosed000000000001"));
    expect(inc).toMatchObject({ status: "open", autoFixPaused: true });
  });

  it("ignores PRs that are not Patchborn's", async () => {
    const other = {
      ...prPayload(101, true),
      pull_request: { ...prPayload(101, true).pull_request, head: { ref: "feature/x" } },
    };
    expect((await delivery("pull_request", other, "d-3")).statusCode).toBe(202);
  });

  it("uninstalling the App unlinks the repository", async () => {
    await delivery("installation", { action: "deleted", installation: { id: 42 } }, "d-4");
    const row = await withOrg(t.db, A, (tx) => getApp(tx, A.appId));
    expect(row).toMatchObject({ githubInstallationId: null, repoFullName: null });
  });
});

describe("Install it for me (M5.1)", () => {
  const post = (sess: string, appId: string) =>
    app.inject({
      method: "POST",
      url: `/api/apps/${appId}/onboarding-pr`,
      headers: as(sess),
      payload: {},
    });

  it("needs a connected repository", async () => {
    const res = await post("b", B.appId);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: "state_conflict" } });
  });

  it("queues the onboarding job once, then returns the opened PR", async () => {
    await withOrg(t.db, A, (tx) =>
      linkRepository(tx, A.appId, {
        installationId: 42,
        fullName: "acme/shop",
        defaultBranch: "main",
      }),
    );
    expect((await post("a", A.appId)).statusCode).toBe(202);
    expect(jobs.take(QUEUES.onboardingPr)).toEqual([
      { orgId: A.orgId, appId: A.appId, userId: A.userId },
    ]);
    await withOrg(t.db, A, (tx) =>
      setOnboardingPr(tx, A.appId, "https://github.com/acme/shop/pull/9"),
    );
    const again = await post("a", A.appId);
    expect(again.json()).toEqual({ queued: false, url: "https://github.com/acme/shop/pull/9" });
    expect(jobs.take(QUEUES.onboardingPr)).toEqual([]);
  });

  it("other orgs cannot trigger it", async () => {
    expect((await post("b", A.appId)).statusCode).toBe(404);
  });
});
