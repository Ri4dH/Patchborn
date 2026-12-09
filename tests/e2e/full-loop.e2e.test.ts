import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  getEnvironment,
  getIncident,
  linkRepository,
  listActiveVirtualPatches,
  listIncidents,
  recordAutoFixConsent,
  updateAppSettings,
  withOrg,
} from "@patchborn/db";
import { FakeGitHubApp } from "@patchborn/github";
import { ENV_VARS } from "@patchborn/shared";
import {
  drainInMemory,
  FakeFixRunner,
  handleQuietCheck,
  LogEmailSender,
  unlimitedQuota,
  type WorkerDeps,
} from "@patchborn/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exploits } from "./exploits/catalog.ts";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Cloud, eventually, startCloud } from "./support/cloud.ts";
import { type Databases, startDatabases } from "./support/databases.ts";
import { gitDiffFiles } from "./support/git.ts";

/**
 * M4.8 full loop, locally: attack → incident + virtual patch → fix PR (fake agent, fake
 * GitHub) → merged webhook → deployed SHA in a heartbeat → verifying → quiet period →
 * resolved, virtual patch lifted. Real SDK, API, DB, grouper, pipeline and lifecycle jobs.
 */
const REPO = "acme/vulnerable-express";
const USERS = readFileSync(
  new URL("../../examples/vulnerable-express/src/routes/users.ts", import.meta.url),
  "utf8",
);
const FIXED = USERS.replace(
  'const sort = typeof req.query.sort === "string" ? req.query.sort : "id";',
  'const SORTS: Record<string, string> = { id: "id", name: "name" };\n  const sort = SORTS[String(req.query.sort)] ?? "id";',
);
const PATCH = gitDiffFiles(
  { "src/routes/users.ts": USERS },
  {
    "src/routes/users.ts": FIXED,
    "test/users.replay.test.ts": 'import { it } from "vitest";\nit("replays", () => {});\n',
  },
);
const WEBHOOK_SECRET = "e2e-webhook-secret";
const DEPLOYED = "de91000";
/** The release containing the merged fix. */
const RELEASE = "fe1ea5e";
const MERGE = "fedcba9";

let dbs: Databases;
let cloud: Cloud;
const gh = new FakeGitHubApp();
let app: RunningApp;
let worker: NodeJS.Timeout;
let clock = Date.now();

beforeAll(async () => {
  gh.heads.set(`${REPO}#main`, DEPLOYED);
  gh.files.set(
    `${REPO}@${DEPLOYED}:package.json`,
    JSON.stringify({
      name: "vulnerable-express",
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "5.1.2" },
    }),
  );
  gh.files.set(`${REPO}@${DEPLOYED}:src/routes/users.ts`, USERS);
  gh.compareResults.set(`${MERGE}...${DEPLOYED}`, { status: "behind", aheadBy: 0, behindBy: 1 });
  gh.compareResults.set(`${MERGE}...${RELEASE}`, { status: "ahead", aheadBy: 1, behindBy: 0 });
  [dbs, cloud] = await Promise.all([
    startDatabases(),
    startCloud({
      github: { app: gh, slug: "test", webhookSecret: WEBHOOK_SECRET, stateSecret: "x".repeat(32) },
    }),
  ]);
  await withOrg(cloud.db, cloud.tenant, async (tx) => {
    await linkRepository(tx, cloud.tenant.appId, {
      installationId: 42,
      fullName: REPO,
      defaultBranch: "main",
    });
    await updateAppSettings(tx, cloud.tenant.appId, { autoFix: true });
    await recordAutoFixConsent(tx, cloud.tenant.appId, "usr_test", new Date());
  });
  const runner = new FakeFixRunner(
    [
      {
        patch: PATCH,
        report: JSON.stringify({
          status: "fixed",
          summary: "s",
          rootCause: "r",
          fixDescription: "f",
          safePattern: "Allowlist for identifiers",
          testFile: "test/users.replay.test.ts",
          commands: { install: "i", test: "t", singleTest: "s" },
          results: {
            baseline: { exitCode: 0, failingTests: [] },
            before: { exitCode: 1 },
            after: { exitCode: 0, failingTests: [] },
          },
          risks: [],
        }),
      },
    ],
    [
      {
        files: {
          "setup.code": "0",
          "install.code": "0",
          "install.log": "",
          "baseline.code": "0",
          "baseline.log": "ok",
          "apply-test.code": "0",
          "before.code": "1",
          "before.log": "x",
          "apply.code": "0",
          "after-single.code": "0",
          "after.code": "0",
          "after.log": "ok",
        },
      },
    ],
  );
  const deps: WorkerDeps = {
    db: cloud.db,
    jobs: cloud.jobs,
    now: () => new Date(clock),
    log: { info: () => {}, warn: () => {} },
    email: new LogEmailSender(),
    dashboardOrigin: "http://127.0.0.1",
    fix: {
      runner,
      github: gh,
      config: {
        FIXER_AGENT_ID: "agent_f",
        FIXER_AGENT_VERSION: 1,
        VERIFIER_AGENT_ID: "agent_v",
        VERIFIER_AGENT_VERSION: 1,
        FIX_ENVIRONMENT_ID: "env_f",
        FIX_BUDGET_USD: 4,
        VERIFY_BUDGET_USD: 1,
      },
      quota: unlimitedQuota,
      sessionTimeoutMs: 60_000,
    },
  };
  worker = setInterval(() => void drainInMemory(deps, cloud.jobs).catch(() => {}), 300);
  (globalThis as { __deps?: WorkerDeps }).__deps = deps;
  app = await deploy(DEPLOYED);
}, 240_000);

/** Starts the example app as release `gitSha`. */
function deploy(gitSha: string): Promise<RunningApp> {
  return startApp({
    env: {
      EXAMPLE_PG_URL: dbs.pgUrl,
      EXAMPLE_MYSQL_URL: dbs.mysqlUrl,
      [ENV_VARS.token]: cloud.tenant.token,
      [ENV_VARS.endpoint]: cloud.url,
      [ENV_VARS.configPublicKey]: cloud.publicKey,
      [ENV_VARS.gitSha]: gitSha,
    },
    nodeArgs: ["--import", "@patchborn/node/register"],
  });
}

afterAll(async () => {
  clearInterval(worker);
  await app?.stop();
  await Promise.allSettled([dbs?.stop(), cloud?.stop()]);
});

const scope = () => ({ orgId: cloud.tenant.orgId });

describe("full loop (M4.8)", () => {
  it("attack → incident + virtual patch → verified fix PR", async () => {
    expect((await exploits.find((e) => e.name === "sqli-orderby-pg")?.run(app))?.succeeded).toBe(
      true,
    );
    const inc = await eventually(
      async () =>
        (
          await withOrg(cloud.db, scope(), (tx) => listIncidents(tx, { appId: cloud.tenant.appId }))
        )[0]?.prUrl
          ? (
              await withOrg(cloud.db, scope(), (tx) =>
                listIncidents(tx, { appId: cloud.tenant.appId }),
              )
            )[0]
          : null,
      30_000,
    );
    expect(inc).toMatchObject({
      status: "fix_proposed",
      prUrl: `https://github.com/${REPO}/pull/1`,
    });
    expect(gh.pulls[0]?.title).toMatch(
      /^fix\(security\): allowlist for identifiers in getUsers \(SQL injection\)/,
    );
    expect(gh.commits[0]?.files.find((f) => f.path === "src/routes/users.ts")?.content).toBe(FIXED);
  }, 60_000);

  it("merged webhook → fix_merged; a release containing the merge commit → verifying", async () => {
    const body = JSON.stringify({
      action: "closed",
      pull_request: {
        number: 1,
        merged: true,
        merge_commit_sha: MERGE,
        head: { ref: gh.pulls[0]?.head },
        base: { ref: "main" },
      },
      repository: { full_name: REPO },
    });
    const res = await fetch(`${cloud.url}/webhooks/github`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-github-delivery": "e2e-1",
        "x-hub-signature-256": `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex")}`,
      },
      body,
    });
    expect(res.status).toBe(202);
    const inc = (
      await withOrg(cloud.db, scope(), (tx) => listIncidents(tx, { appId: cloud.tenant.appId }))
    )[0];
    const id = inc?.id as string;
    expect((await withOrg(cloud.db, scope(), (tx) => getIncident(tx, id))).status).toBe(
      "fix_merged",
    );
    // redeploy: the new release's first heartbeat reports RELEASE → fix.verify-deploy
    await app.stop();
    app = await deploy(RELEASE);
    await eventually(
      async () =>
        (await withOrg(cloud.db, scope(), (tx) => getIncident(tx, id))).status === "verifying",
      75_000,
      1000,
    );
  }, 90_000);

  it("quiet period without attacks → resolved and the virtual patch lifted (config bumped)", async () => {
    const id = (
      await withOrg(cloud.db, scope(), (tx) => listIncidents(tx, { appId: cloud.tenant.appId }))
    )[0]?.id as string;
    const before = (
      await withOrg(cloud.db, scope(), (tx) => getEnvironment(tx, cloud.tenant.environmentId))
    ).configVersion;
    clock = Date.now() + 25 * 3600_000;
    await handleQuietCheck((globalThis as { __deps?: WorkerDeps }).__deps as WorkerDeps);
    expect((await withOrg(cloud.db, scope(), (tx) => getIncident(tx, id))).status).toBe("resolved");
    expect(
      await withOrg(cloud.db, scope(), (tx) =>
        listActiveVirtualPatches(tx, cloud.tenant.environmentId),
      ),
    ).toEqual([]);
    expect(
      (await withOrg(cloud.db, scope(), (tx) => getEnvironment(tx, cloud.tenant.environmentId)))
        .configVersion,
    ).toBeGreaterThan(before);
  });
});
