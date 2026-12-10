import { randomBytes } from "node:crypto";
import { saveSlackInstallation, setOrgBilling, withOrg } from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { ACTIONS, encryptSecret, FakeSlackApi } from "@patchborn/slack";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleNotify } from "../src/jobs/notify.js";
import { openIncident, workerDeps } from "./fix-fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
const key = randomBytes(32).toString("base64");
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("notifications through the Slack app (M6.6)", () => {
  it("posts a message with buttons to the installed channel with the decrypted bot token", async () => {
    const incidentId = await openIncident(t.db, A, "9".repeat(32));
    await withOrg(t.db, A, async (tx) => {
      await saveSlackInstallation(tx, {
        orgId: A.orgId,
        teamId: "T1",
        teamName: "Acme",
        botTokenEnc: encryptSecret("xoxb-real", key),
        channelId: "C77",
        channelName: "#sec",
        installedBy: A.userId,
      });
    });
    const api = new FakeSlackApi();
    const deps = {
      ...workerDeps(t.db, new InMemoryJobQueue()),
      slackApp: { api, tokenKey: key },
      billingEnabled: true,
    };
    const job = { orgId: A.orgId, incidentId, kind: "incident_opened" as const };
    expect(await handleNotify(deps, job)).toMatchObject({ slack: false }); // free plan: no Slack
    await withOrg(t.db, A, (tx) => setOrgBilling(tx, A.orgId, { plan: "team" }));
    const other = await openIncident(t.db, A, "8".repeat(32));
    expect(await handleNotify(deps, { ...job, incidentId: other })).toMatchObject({ slack: true });
    expect(api.posted[0]).toMatchObject({
      botToken: "xoxb-real",
      channel: "C77",
      text: expect.stringMatching(/SQL injection/),
    });
    const blocks = JSON.stringify(api.posted[0]?.blocks);
    expect(blocks).toContain(ACTIONS.ignore);
    expect(blocks).toContain(ACTIONS.retryFix);
    expect(blocks).not.toContain("DROP"); // no payloads
  });
});
