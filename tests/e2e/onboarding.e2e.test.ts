import { readFileSync } from "node:fs";
import { listInstances, withOrg } from "@patchborn/db";
import { ENV_VARS, SDK_PACKAGE_NAME, SDK_VERSION } from "@patchborn/shared";
import { planOnboarding } from "@patchborn/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Cloud, eventually, startCloud } from "./support/cloud.ts";
import { type Databases, startDatabases } from "./support/databases.ts";

/**
 * M5.1 AC: the "Install it for me" PR makes the app report. The example app plays a customer
 * repo without the SDK; the planned start script is what the customer's host would run.
 */
const exampleDir = new URL("../../examples/vulnerable-express/", import.meta.url);
let dbs: Databases;
let cloud: Cloud;
let app: RunningApp | undefined;

beforeAll(async () => {
  [dbs, cloud] = await Promise.all([startDatabases(), startCloud()]);
}, 240_000);
afterAll(async () => {
  await app?.stop();
  await Promise.allSettled([dbs?.stop(), cloud?.stop()]);
});

describe("onboarding PR → app reports (M5.1)", () => {
  it("the planned start script loads the SDK and the first heartbeat arrives", async () => {
    const pkg = JSON.parse(readFileSync(new URL("package.json", exampleDir), "utf8"));
    delete pkg.dependencies[SDK_PACKAGE_NAME]; // the customer's repo before the PR
    pkg.scripts = { start: pkg.scripts.start };
    const files: Record<string, string> = { "package.json": JSON.stringify(pkg, null, 2) };
    const plan = await planOnboarding(async (p) => files[p] ?? null, SDK_VERSION);
    if ("skip" in plan) throw new Error(plan.skip);
    expect(plan.method).toBe("start-script");
    const next = JSON.parse(plan.files.find((f) => f.path === "package.json")?.content ?? "{}");
    expect(next.dependencies[SDK_PACKAGE_NAME]).toBe(`^${SDK_VERSION}`);

    // "node <flags> dist/server.js" → run exactly those flags
    const [bin, ...rest] = (next.scripts.start as string).split(/\s+/);
    expect(bin).toBe("node");
    expect(rest.at(-1)).toBe("dist/server.js");
    app = await startApp({
      env: {
        EXAMPLE_PG_URL: dbs.pgUrl,
        EXAMPLE_MYSQL_URL: dbs.mysqlUrl,
        [ENV_VARS.token]: cloud.tenant.token,
        [ENV_VARS.endpoint]: cloud.url,
        [ENV_VARS.configPublicKey]: cloud.publicKey,
      },
      nodeArgs: rest.slice(0, -1),
    });
    const started = Date.now();
    const instances = await eventually(async () => {
      const list = await withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
        listInstances(tx, [cloud.tenant.environmentId]),
      );
      return list.length > 0 ? list : null;
    }, 60_000);
    expect(
      Object.values(instances[0]?.mode as Record<string, string>).every((m) => m === "monitor"),
    ).toBe(true);
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 120_000);
});
