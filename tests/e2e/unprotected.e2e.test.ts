import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exploits, safeRequests } from "./exploits/catalog.ts";
import { type RunningApp, startApp } from "./support/app-process.ts";
import { type Databases, startDatabases } from "./support/databases.ts";

/** M0.4 AC: every exploit succeeds against the app without the SDK. */
describe("vulnerable-express without Patchborn", () => {
  let dbs: Databases;
  let app: RunningApp;

  beforeAll(async () => {
    dbs = await startDatabases();
    app = await startApp({ env: { EXAMPLE_PG_URL: dbs.pgUrl, EXAMPLE_MYSQL_URL: dbs.mysqlUrl } });
  });

  afterAll(async () => {
    await app?.stop();
    await dbs?.stop();
  });

  it.each(exploits.map((e) => [e.name, e] as const))(
    "exploit %s succeeds",
    async (_name, exploit) => {
      const r = await exploit.run(app);
      expect(r.succeeded, `${r.name}: HTTP ${r.status} ${r.evidence}`).toBe(true);
    },
  );

  it.each(safeRequests.map((s) => [s.name, s] as const))(
    "safe request %s works",
    async (_name, s) => {
      const res = await fetch(`${app.baseUrl}${s.path}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(s.expect);
    },
  );
});
