import {
  appendEvents,
  getEnvironment,
  getIncident,
  listActiveVirtualPatches,
  schema,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { InMemoryJobQueue, QUEUES } from "@patchborn/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeFixRunner } from "../src/fix/fake-runner.js";
import { handleFixStart } from "../src/fix/pipeline.js";
import { handleGroup } from "../src/jobs/group.js";
import { handleQuietCheck, handleRetention, handleVerifyDeploy } from "../src/jobs/lifecycle.js";
import { fakeRepo, goodFix, goodVerify, openIncident, workerDeps } from "./fix-fixtures.js";
import { detection, ingest } from "./fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

let t: TestDb;
let A: Tenant;
const gh = fakeRepo();
const runner = new FakeFixRunner([goodFix(), goodFix()], [goodVerify(), goodVerify()]);
const jobs = new InMemoryJobQueue();
let clock = Date.now();

beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

const deps = () => ({
  ...workerDeps(t.db, jobs, { runner, github: gh }),
  now: () => new Date(clock),
});
const status = async (id: string) => (await withOrg(t.db, A, (tx) => getIncident(tx, id))).status;

/** An incident whose fix PR was merged with `fedcba9`. */
async function mergedIncident(fp: string): Promise<string> {
  const id = await openIncident(t.db, A, fp);
  await handleFixStart(deps(), deps().fix as never, {
    orgId: A.orgId,
    incidentId: id,
    manual: false,
  });
  await withOrg(t.db, A, async (tx) => {
    const inc = await getIncident(tx, id);
    await appendEvents(tx, {
      orgId: A.orgId,
      streamType: "incident",
      streamId: id,
      expectedVersion: inc.version,
      actor: "system",
      events: [
        {
          type: "PullRequestMerged",
          payload: { prNumber: inc.prNumber as number, mergeCommitSha: "fedcba9" },
        },
      ],
    });
  });
  return id;
}

describe("deploy detection (M4.8)", () => {
  it("a heartbeat SHA that does not contain the merge commit changes nothing", async () => {
    const id = await mergedIncident("a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1");
    gh.compareResults.set("fedcba9...0ld0000", { status: "behind", aheadBy: 0, behindBy: 3 });
    expect(
      await handleVerifyDeploy(deps(), {
        orgId: A.orgId,
        environmentId: A.environmentId,
        instanceId: "ins_1",
        gitSha: "0ld0000".replace("l", "1"),
      }),
    ).toEqual([]);
    expect(await status(id)).toBe("fix_merged");
  });

  it("a deployed SHA ahead of the merge commit → FixDeployed → verifying", async () => {
    const id = (await withOrg(t.db, A, (tx) => tx.select().from(schema.incidents))).find(
      (i) => i.status === "fix_merged",
    )?.id as string;
    gh.compareResults.set("fedcba9...dee1234", { status: "ahead", aheadBy: 2, behindBy: 0 });
    expect(
      await handleVerifyDeploy(deps(), {
        orgId: A.orgId,
        environmentId: A.environmentId,
        instanceId: "ins_1",
        gitSha: "dee1234",
      }),
    ).toEqual([id]);
    expect(await status(id)).toBe("verifying");
  });
});

describe("quiet period → resolved, virtual patch lifted (M4.8)", () => {
  it("waits for the quiet period, then resolves and lifts the patch", async () => {
    const id = (await withOrg(t.db, A, (tx) => tx.select().from(schema.incidents))).find(
      (i) => i.status === "verifying",
    )?.id as string;
    const inc = await withOrg(t.db, A, (tx) => getIncident(tx, id));
    clock = inc.updatedAt.getTime() + 23 * 3600_000;
    expect(await handleQuietCheck(deps())).toEqual([]);
    const versionBefore = (await withOrg(t.db, A, (tx) => getEnvironment(tx, A.environmentId)))
      .configVersion;
    clock = inc.updatedAt.getTime() + 25 * 3600_000;
    expect(await handleQuietCheck(deps())).toEqual([id]);
    expect(await status(id)).toBe("resolved");
    expect(
      (await withOrg(t.db, A, (tx) => listActiveVirtualPatches(tx, A.environmentId))).some(
        (v) => v.fingerprint === inc.fingerprint,
      ),
    ).toBe(false);
    expect(
      (await withOrg(t.db, A, (tx) => getEnvironment(tx, A.environmentId))).configVersion,
    ).toBeGreaterThan(versionBefore);
    expect(jobs.take(QUEUES.notify).some((j) => j.kind === "incident_resolved")).toBe(true);
  });

  it("a regression after resolution reopens the incident and re-activates the patch", async () => {
    const inc = (await withOrg(t.db, A, (tx) => tx.select().from(schema.incidents))).find(
      (i) => i.status === "resolved",
    );
    await ingest(t.db, A, [detection(inc?.fingerprint as string)]);
    await handleGroup(deps(), { orgId: A.orgId, environmentId: A.environmentId });
    expect(await status(inc?.id as string)).toBe("open");
    expect(
      (await withOrg(t.db, A, (tx) => listActiveVirtualPatches(tx, A.environmentId))).some(
        (v) => v.fingerprint === inc?.fingerprint,
      ),
    ).toBe(true);
  });
});

describe("retention (docs/09)", () => {
  it("deletes agent sessions older than 7 days exactly once", async () => {
    await withSystem(t.db, (tx) =>
      tx.execute(
        sql`UPDATE domain_events SET created_at = now() - interval '8 days' WHERE type = 'FixSessionCreated'`,
      ),
    );
    clock = Date.now();
    const first = await handleRetention(deps());
    expect(first.sessions).toBeGreaterThan(0);
    expect(runner.deleted.length).toBe(first.sessions);
    expect((await handleRetention(deps())).sessions).toBe(0);
  });

  it("deletes instance metadata 30 days after the last heartbeat, keeps live ones (docs/09)", async () => {
    await withSystem(t.db, (tx) =>
      tx.execute(sql`INSERT INTO instances (id, org_id, environment_id, hostname_hash, node_version, sdk_version, git_sha, mode, counters, last_heartbeat_at)
        VALUES ('ins_old', ${A.orgId}, ${A.environmentId}, 'h', '24', '0.1.0', 'abc', '{}'::jsonb, '{}'::jsonb, now() - interval '31 days'),
               ('ins_new', ${A.orgId}, ${A.environmentId}, 'h', '24', '0.1.0', 'abc', '{}'::jsonb, '{}'::jsonb, now() - interval '29 days')`),
    );
    clock = Date.now();
    expect((await handleRetention(deps())).instances).toBe(1);
    const left = await withSystem(t.db, (tx) =>
      tx.execute(sql`SELECT id FROM instances WHERE id IN ('ins_old', 'ins_new')`),
    );
    expect((left.rows as { id: string }[]).map((r) => r.id)).toEqual(["ins_new"]);
  });

  it("token mints are written to the audit log, asynchronously", async () => {
    const { system } = await import("@patchborn/db");
    system.auditTokenMint(
      t.db,
      "system:worker",
    )({ installationId: 42, purpose: "agent-read", repositories: ["shop"] } as never);
    const rows = await (async () => {
      for (let i = 0; i < 40; i++) {
        const r = await withSystem(t.db, (tx) =>
          tx.execute(
            sql`SELECT actor, action, payload FROM admin_audit_log WHERE action = 'github.token_minted'`,
          ),
        );
        if (r.rows.length) return r.rows;
        await new Promise((res) => setTimeout(res, 50));
      }
      return [];
    })();
    expect(rows).toEqual([
      {
        actor: "system:worker",
        action: "github.token_minted",
        payload: { installationId: 42, purpose: "agent-read", repositories: ["shop"] },
      },
    ]);
  });
});
