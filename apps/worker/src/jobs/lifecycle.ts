import {
  appendEvents,
  countDetectionsSince,
  deleteExpiredFixOutputs,
  findVirtualPatch,
  getApp,
  getAppSettings,
  type IncidentRow,
  listIncidentsByStatus,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { type JobPayload, QUEUES } from "@patchborn/jobs";
import { limitsFor, planOf, RETENTION } from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";

/**
 * `fix.verify-deploy` (docs/06): a heartbeat reported a deployed SHA. For each incident of
 * that environment whose PR is merged, ask GitHub whether the merge commit is contained in
 * the deployed commit; if so → FixDeployed (→ verifying).
 */
export async function handleVerifyDeploy(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.verifyDeploy>,
): Promise<string[]> {
  const github = deps.fix?.github;
  if (!github) return [];
  const merged = await withOrg(deps.db, { orgId: job.orgId }, async (tx) =>
    (await listIncidentsByStatus(tx, "fix_merged")).filter(
      (i) => i.environmentId === job.environmentId && i.mergeCommitSha,
    ),
  );
  const deployed: string[] = [];
  for (const inc of merged) {
    const app = await withOrg(deps.db, { orgId: job.orgId }, (tx) => getApp(tx, inc.appId));
    if (!app.repoFullName || !app.githubInstallationId) continue;
    const cmp = await github.compare(
      app.githubInstallationId,
      app.repoFullName,
      inc.mergeCommitSha as string,
      job.gitSha,
    );
    if (cmp.status !== "ahead" && cmp.status !== "identical") continue; // merge commit not in the deployed SHA
    await withOrg(deps.db, { orgId: job.orgId }, async (tx) => {
      const current = (await listIncidentsByStatus(tx, "fix_merged")).find((i) => i.id === inc.id);
      if (!current) return; // raced with another heartbeat
      await appendEvents(tx, {
        orgId: job.orgId,
        streamType: "incident",
        streamId: inc.id,
        expectedVersion: current.version,
        actor: "system",
        events: [
          {
            type: "FixDeployed",
            payload: { deployedSha: job.gitSha.slice(0, 64), instanceId: job.instanceId },
          },
        ],
      });
    });
    deployed.push(inc.id);
  }
  return deployed;
}

/** Resolves one verifying incident if its quiet period passed without detections. */
async function resolveIfQuiet(deps: WorkerDeps, orgId: string, inc: IncidentRow): Promise<boolean> {
  return withOrg(deps.db, { orgId }, async (tx) => {
    const settings = await getAppSettings(tx, inc.appId);
    const since = inc.updatedAt; // FixDeployed is the last event while verifying
    const quietMs = settings.quietPeriodHours * 3600_000;
    if (deps.now().getTime() - since.getTime() < quietMs) return false;
    if ((await countDetectionsSince(tx, inc.environmentId, inc.fingerprint, since)) > 0)
      return false; // grouper reopens
    await appendEvents(tx, {
      orgId,
      streamType: "incident",
      streamId: inc.id,
      expectedVersion: inc.version,
      actor: "system",
      events: [
        { type: "IncidentResolved", payload: { quietPeriodHours: settings.quietPeriodHours } },
      ],
    });
    const vp = await findVirtualPatch(tx, inc.environmentId, inc.fingerprint);
    if (vp?.status === "active") {
      await appendEvents(tx, {
        orgId,
        streamType: "virtual_patch",
        streamId: vp.id,
        expectedVersion: vp.version,
        actor: "system",
        events: [{ type: "VirtualPatchLifted", payload: { reason: "resolved" } }],
      });
    }
    return true;
  });
}

/** `incident.quiet-check` (cron, every 15 min): verifying + quiet period over → resolved, patch lifted. */
export async function handleQuietCheck(deps: WorkerDeps): Promise<string[]> {
  const resolved: string[] = [];
  for (const orgId of await withSystem(deps.db, (tx) => system.listOrgIds(tx))) {
    const verifying = await withOrg(deps.db, { orgId }, (tx) =>
      listIncidentsByStatus(tx, "verifying"),
    );
    for (const inc of verifying) {
      if (await resolveIfQuiet(deps, orgId, inc)) {
        resolved.push(inc.id);
        await deps.jobs.send(QUEUES.notify, {
          orgId,
          incidentId: inc.id,
          kind: "incident_resolved",
        });
      }
    }
  }
  return resolved;
}

/** Days after which agent sessions (and the repo code they held) are deleted (docs/09). */
export const AGENT_SESSION_RETENTION_DAYS = RETENTION.agentSessionDays;

/**
 * `retention` (cron, daily): detection partitions ahead, detections past each org's
 * retention, and agent sessions older than 7 days (docs/06, docs/09 data inventory).
 */
export async function handleRetention(
  deps: WorkerDeps,
): Promise<{ detections: number; sessions: number; fixOutputs: number; instances: number }> {
  await withSystem(deps.db, (tx) => system.ensureDetectionPartitions(tx, 3));
  let detections = 0;
  for (const orgId of await withSystem(deps.db, (tx) => system.listOrgIds(tx))) {
    detections += await withSystem(deps.db, async (tx) => {
      // settings may ask for more than the plan keeps (e.g. after a downgrade): the plan wins
      const days = Math.min(
        await system.orgRetentionDays(tx, orgId),
        limitsFor(planOf(await system.orgPlan(tx, orgId)), deps.billingEnabled === true)
          .maxRetentionDays,
      );
      return system.deleteExpiredDetections(tx, orgId, days);
    });
  }
  let sessions = 0;
  const runner = deps.fix?.runner;
  if (runner) {
    const cutoff = new Date(deps.now().getTime() - AGENT_SESSION_RETENTION_DAYS * 86_400_000);
    for (const sessionId of await withSystem(deps.db, (tx) =>
      system.agentSessionsCreatedBefore(tx, cutoff),
    )) {
      try {
        await runner.deleteSession(sessionId);
        await withSystem(deps.db, (tx) => system.markAgentSessionDeleted(tx, sessionId));
        sessions++;
      } catch (err) {
        deps.log.warn("agent session delete failed", {
          sessionId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
  const fixOutputs = await withSystem(deps.db, (tx) => deleteExpiredFixOutputs(tx, deps.now()));
  const instances = await withSystem(deps.db, (tx) => system.deleteStaleInstances(tx, deps.now()));
  return { detections, sessions, fixOutputs, instances };
}
