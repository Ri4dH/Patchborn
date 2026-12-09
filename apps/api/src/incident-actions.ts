import {
  appendEvents,
  type Db,
  findVirtualPatch,
  getAppSettings,
  getIncident,
  withOrg,
} from "@patchborn/db";
import { type JobQueue, QUEUES } from "@patchborn/jobs";
import { ApiError } from "./errors.js";

/** Who acts: an org member identified by the dashboard session or a linked Slack user. */
export interface Actor {
  orgId: string;
  userId: string;
}

export const AUTO_FIX_CONSENT_REQUIRED =
  "Auto-fix sends the code of affected files to the fix agent (Anthropic) for each incident. An admin must accept this in the app's settings first.";

/** "Not an attack": ignore the incident and lift its virtual patch (dashboard, Slack). */
export async function ignoreIncident(
  db: Db,
  a: Actor,
  incidentId: string,
  reason: string,
): Promise<void> {
  await withOrg(db, { orgId: a.orgId, userId: a.userId }, async (tx) => {
    const inc = await getIncident(tx, incidentId);
    await appendEvents(tx, {
      orgId: a.orgId,
      streamType: "incident",
      streamId: incidentId,
      expectedVersion: inc.version,
      actor: `user:${a.userId}`,
      events: [{ type: "IncidentIgnored", payload: { reason, by: a.userId } }],
    });
    const vp = await findVirtualPatch(tx, inc.environmentId, inc.fingerprint);
    if (vp?.status === "active") {
      await appendEvents(tx, {
        orgId: a.orgId,
        streamType: "virtual_patch",
        streamId: vp.id,
        expectedVersion: vp.version,
        actor: `user:${a.userId}`,
        events: [{ type: "VirtualPatchLifted", payload: { reason: "manual" } }],
      });
    }
  });
}

/** Manual (re)try of the fix agent, with the consent and state checks (dashboard, Slack). */
export async function requestFix(
  db: Db,
  jobs: JobQueue,
  a: Actor,
  incidentId: string,
): Promise<void> {
  const { inc, settings } = await withOrg(db, { orgId: a.orgId, userId: a.userId }, async (tx) => {
    const inc = await getIncident(tx, incidentId);
    return { inc, settings: await getAppSettings(tx, inc.appId) };
  });
  if (!settings.autoFixConsent) throw new ApiError("state_conflict", AUTO_FIX_CONSENT_REQUIRED);
  if (inc.status !== "open" && inc.status !== "needs_human") {
    throw new ApiError("state_conflict", `A fix cannot start while the incident is ${inc.status}.`);
  }
  await jobs.send(
    QUEUES.fixStart,
    { orgId: a.orgId, incidentId, manual: true },
    { singletonKey: incidentId },
  );
}
