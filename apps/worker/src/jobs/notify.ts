import {
  getApp,
  getAppSettings,
  getIncident,
  lastNotification,
  recordNotification,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import type { JobPayload, QUEUES } from "@patchborn/jobs";
import type { WorkerDeps } from "../deps.js";
import { renderIncidentEmail } from "../notify/templates.js";

/** Max one message per incident per hour per channel (docs/06 §Worker jobs). */
export const DEBOUNCE_MS = 60 * 60_000;

/** `notify`: email owners/admins about an incident event, debounced (M3.7). */
export async function handleNotify(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.notify>,
): Promise<{ sent: number; skipped?: string }> {
  const scope = { orgId: job.orgId };
  const ctx = await withOrg(deps.db, scope, async (tx) => {
    const incident = await getIncident(tx, job.incidentId);
    const app = await getApp(tx, incident.appId);
    const settings = await getAppSettings(tx, incident.appId);
    const last = await lastNotification(tx, incident.id, "email");
    return { incident, app, settings, last };
  });
  if (!ctx.settings.notifications.email) return { sent: 0, skipped: "email disabled" };
  if (ctx.last && deps.now().getTime() - ctx.last.sentAt.getTime() < DEBOUNCE_MS)
    return { sent: 0, skipped: "debounced" };

  const recipients = await withSystem(deps.db, (tx) =>
    system.orgNotificationRecipients(tx, job.orgId),
  );
  let sent = 0;
  for (const r of recipients) {
    await deps.email.send(
      renderIncidentEmail(job.kind, ctx.incident, ctx.app.name, deps.dashboardOrigin, r.email),
    );
    sent++;
  }
  await withOrg(deps.db, scope, (tx) =>
    recordNotification(tx, {
      orgId: job.orgId,
      incidentId: job.incidentId,
      channel: "email",
      kind: job.kind,
      recipient: recipients.map((r) => r.email).join(","),
      now: deps.now(),
    }),
  );
  return { sent };
}
