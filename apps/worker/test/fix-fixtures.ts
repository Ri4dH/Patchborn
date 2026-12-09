import {
  type Db,
  linkRepository,
  listIncidents,
  recordAutoFixConsent,
  updateAppSettings,
  withOrg,
} from "@patchborn/db";
import { FakeGitHubApp } from "@patchborn/github";
import { InMemoryJobQueue } from "@patchborn/jobs";
import type { FixReport } from "@patchborn/shared/schemas";
import type { WorkerDeps } from "../src/deps.js";
import type { FixAgentConfig } from "../src/fix/config.js";
import { unlimitedQuota } from "../src/fix/context.js";
import type { FakeFixRunner } from "../src/fix/fake-runner.js";
import type { FixRunResult, VerifyRunResult } from "../src/fix/runner.js";
import { handleGroup } from "../src/jobs/group.js";
import { LogEmailSender } from "../src/notify/email.js";
import { detection, ingest } from "./fixtures.js";
import { gitDiff } from "./git-helpers.js";
import type { Tenant } from "./helpers.js";

export const SHA = "abc1234def";
export const SRC = "src/routes/users.ts";
export const VULN =
  'import { pool } from "../db";\nexport async function getUsers(sort: string) {\n  return pool.query(`SELECT * FROM users ORDER BY ${sort}`);\n}\n';
export const FIXED =
  'import { pool } from "../db";\nconst SORTS = { name: "name", id: "id" } as const;\nexport async function getUsers(sort: string) {\n  const col = SORTS[sort as keyof typeof SORTS] ?? "id";\n  return pool.query(`SELECT * FROM users ORDER BY ${col}`);\n}\n';
export const TEST_FILE = "test/users.replay.test.ts";
export const PATCH = gitDiff(
  { [SRC]: VULN },
  {
    [SRC]: FIXED,
    [TEST_FILE]: 'import { it } from "vitest";\nit("replays the attack", () => {});\n',
  },
);
export const REPORT: FixReport = {
  status: "fixed",
  summary: "ORDER BY took raw input.",
  rootCause: "Identifier interpolation.",
  fixDescription: "Allowlist for sort columns.",
  safePattern: "Allowlist for identifiers",
  testFile: TEST_FILE,
  commands: { install: "pnpm i", test: "pnpm test", singleTest: "pnpm vitest run x" },
  results: {
    baseline: { exitCode: 0, failingTests: [] },
    before: { exitCode: 1 },
    after: { exitCode: 0, failingTests: [] },
  },
  risks: [],
};
export const PASSING_VERIFY: Record<string, string> = {
  "setup.code": "0",
  "install.code": "0",
  "install.log": "",
  "baseline.code": "0",
  "baseline.log": "ok",
  "apply-test.code": "0",
  "before.code": "1",
  "before.log": "FAIL",
  "apply.code": "0",
  "after-single.code": "0",
  "after.code": "0",
  "after.log": "ok",
};
export const CONFIG: FixAgentConfig = {
  FIXER_AGENT_ID: "agent_fix",
  FIXER_AGENT_VERSION: 7,
  VERIFIER_AGENT_ID: "agent_ver",
  VERIFIER_AGENT_VERSION: 3,
  FIX_ENVIRONMENT_ID: "env_fix",
  FIX_BUDGET_USD: 4,
  VERIFY_BUDGET_USD: 1,
};

/** GitHub with the vulnerable repo at SHA (deployed) and main HEAD. */
export function fakeRepo(): FakeGitHubApp {
  const gh = new FakeGitHubApp();
  gh.heads.set("acme/shop#main", SHA);
  for (const ref of [SHA]) {
    gh.files.set(
      `acme/shop@${ref}:package.json`,
      JSON.stringify({
        name: "shop",
        scripts: { test: "vitest run" },
        devDependencies: { vitest: "5" },
      }),
    );
    gh.files.set(`acme/shop@${ref}:pnpm-lock.yaml`, "lockfileVersion: 9\n");
    gh.files.set(`acme/shop@${ref}:${SRC}`, VULN);
  }
  return gh;
}

/** Connects the repo, enables auto-fix and opens one SQL incident with an app frame on SRC. */
export async function openIncident(db: Db, t: Tenant, fingerprint: string): Promise<string> {
  await withOrg(db, t, async (tx) => {
    await linkRepository(tx, t.appId, {
      installationId: 42,
      fullName: "acme/shop",
      defaultBranch: "main",
    });
    await updateAppSettings(tx, t.appId, { autoFix: true });
    await recordAutoFixConsent(tx, t.appId, "usr_test", new Date());
  });
  await ingest(db, t, [
    detection(fingerprint, {
      appFrame: { file: SRC, line: 3, column: 10, function: "getUsers" },
      appFrames: [{ file: SRC, line: 3, column: 10, function: "getUsers" }],
    }),
  ]);
  const deps = workerDeps(db, new InMemoryJobQueue());
  await handleGroup(deps, { orgId: t.orgId, environmentId: t.environmentId });
  const inc = (await withOrg(db, t, (tx) => listIncidents(tx, { appId: t.appId }))).find(
    (i) => i.fingerprint === fingerprint,
  );
  return inc?.id as string;
}

export function workerDeps(
  db: Db,
  jobs: InMemoryJobQueue,
  fix?: { runner: FakeFixRunner; github: FakeGitHubApp },
): WorkerDeps {
  return {
    db,
    jobs,
    now: () => new Date(),
    log: { info: () => {}, warn: () => {} },
    email: new LogEmailSender(),
    dashboardOrigin: "https://app.example.test",
    ...(fix
      ? {
          fix: {
            runner: fix.runner,
            github: fix.github,
            config: CONFIG,
            quota: unlimitedQuota,
            sessionTimeoutMs: 60_000,
          },
        }
      : {}),
  };
}

export const goodFix = (over: Partial<FixRunResult> = {}): Partial<FixRunResult> => ({
  patch: PATCH,
  report: JSON.stringify(REPORT),
  ...over,
});
export const goodVerify = (over: Partial<VerifyRunResult> = {}): Partial<VerifyRunResult> => ({
  files: PASSING_VERIFY,
  ...over,
});
