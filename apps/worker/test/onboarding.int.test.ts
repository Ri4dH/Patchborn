import { getApp, linkRepository, withOrg } from "@patchborn/db";
import { FakeGitHubApp } from "@patchborn/github";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleOnboardingPr, ONBOARDING_BRANCH } from "../src/onboarding/handler.js";
import { workerDeps } from "./fix-fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("onboarding PR job (M5.1)", () => {
  it("opens one PR with dependency, start flag and README; records it; never twice", async () => {
    const gh = new FakeGitHubApp();
    gh.heads.set("acme/api#main", "c0ffee1");
    gh.files.set(
      "acme/api@c0ffee1:package.json",
      `${JSON.stringify({ name: "api", scripts: { start: "node dist/server.js" }, dependencies: { express: "5.3.0" } }, null, 2)}\n`,
    );
    gh.files.set("acme/api@c0ffee1:package-lock.json", "{}");
    const deps = { ...workerDeps(t.db, new InMemoryJobQueue()), github: gh };
    const job = { orgId: A.orgId, appId: A.appId, userId: A.userId };

    expect(await handleOnboardingPr(deps, job)).toEqual({
      outcome: "skipped",
      reason: "no repository connected",
    });
    await withOrg(t.db, A, (tx) =>
      linkRepository(tx, A.appId, {
        installationId: 7,
        fullName: "acme/api",
        defaultBranch: "main",
      }),
    );

    const r = await handleOnboardingPr(deps, job);
    expect(r).toEqual({
      outcome: "pr_opened",
      url: "https://github.com/acme/api/pull/1",
      method: "start-script",
    });
    expect(gh.commits[0]).toMatchObject({ baseSha: "c0ffee1", branch: ONBOARDING_BRANCH });
    expect(gh.commits[0]?.files.map((f) => f.path)).toEqual(["package.json", "README.md"]);
    expect(gh.pulls[0]).toMatchObject({
      base: "main",
      head: ONBOARDING_BRANCH,
      title: "chore: add Patchborn runtime protection",
      labels: ["patchborn"],
    });
    expect(gh.pulls[0]?.body).toContain("run `npm install` and push");
    expect((await withOrg(t.db, A, (tx) => getApp(tx, A.appId))).onboardingPrUrl).toBe(
      r.outcome === "pr_opened" ? r.url : "",
    );

    expect(await handleOnboardingPr(deps, job)).toEqual({
      outcome: "skipped",
      reason: "already opened: https://github.com/acme/api/pull/1",
    });
    expect(gh.pulls).toHaveLength(1);
  });
});
