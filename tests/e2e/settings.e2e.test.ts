import { updateAppSettings, withOrg } from "@patchborn/db";
import { ENV_VARS } from "@patchborn/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exploits } from "./exploits/catalog.ts";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Cloud, eventually, startCloud } from "./support/cloud.ts";
import { type Databases, startDatabases } from "./support/databases.ts";

/** M5.5 AC: settings change SDK behavior within 60 s (modes, SSRF allowlist, off). */
let dbs: Databases;
let cloud: Cloud;
let app: RunningApp;
const run = (name: string) =>
  exploits.find((e) => e.name === name)?.run(app) as Promise<{
    succeeded: boolean;
    status: number;
  }>;
const settings = (patch: Parameters<typeof updateAppSettings>[2]) =>
  withOrg(cloud.db, { orgId: cloud.tenant.orgId }, (tx) =>
    updateAppSettings(tx, cloud.tenant.appId, patch),
  );

beforeAll(async () => {
  [dbs, cloud] = await Promise.all([startDatabases(), startCloud()]);
  await settings({ autoShield: false }); // so only modes decide what is blocked
  app = await startApp({
    env: {
      EXAMPLE_PG_URL: dbs.pgUrl,
      EXAMPLE_MYSQL_URL: dbs.mysqlUrl,
      [ENV_VARS.token]: cloud.tenant.token,
      [ENV_VARS.endpoint]: cloud.url,
      [ENV_VARS.configPublicKey]: cloud.publicKey,
    },
    nodeArgs: ["--import", "@patchborn/node/register"],
  });
}, 240_000);
afterAll(async () => {
  await app?.stop();
  await Promise.allSettled([dbs?.stop(), cloud?.stop()]);
});

describe("settings reach running SDKs within 60 s (M5.5)", () => {
  it("watch-only: attacks run", async () => {
    expect((await run("shell-exec-convert")).succeeded).toBe(true);
    expect((await run("ssrf-preview-metadata")).succeeded).toBe(true);
  });

  it("block mode + SSRF allowlist: shell attack blocked, allowlisted host allowed", async () => {
    await settings({
      modes: {
        sql_injection: "block",
        shell_injection: "block",
        path_traversal: "block",
        ssrf: "block",
        nosql_injection: "block",
        prompt_injection: "monitor",
      },
      ssrfAllowlist: ["127.0.0.1"],
    });
    const t0 = Date.now();
    await eventually(
      async () => (await run("shell-exec-convert")).succeeded === false,
      70_000,
      500,
    );
    expect((Date.now() - t0) / 1000).toBeLessThanOrEqual(61);
    expect((await run("sqli-orderby-pg")).status).toBe(403);
    // the metadata mock listens on 127.0.0.1, which is now allowlisted
    expect((await run("ssrf-preview-metadata")).succeeded).toBe(true);
  }, 90_000);

  it("removing the allowlist entry blocks SSRF again; turning a detector off lets it through", async () => {
    await settings({
      ssrfAllowlist: [],
      modes: {
        sql_injection: "block",
        shell_injection: "off",
        path_traversal: "block",
        ssrf: "block",
        nosql_injection: "block",
        prompt_injection: "monitor",
      },
    });
    const t0 = Date.now();
    await eventually(
      async () => (await run("ssrf-preview-metadata")).succeeded === false,
      70_000,
      500,
    );
    expect((Date.now() - t0) / 1000).toBeLessThanOrEqual(61);
    expect((await run("shell-exec-convert")).succeeded).toBe(true);
  }, 90_000);
});
