import {
  getApp,
  getAppSettings,
  getIncident,
  getOrgBilling,
  lastNotification,
  recordNotification,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import type { JobPayload, QUEUES } from "@patchborn/jobs";
import { PLAN_LIMITS } from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";
import { slackTextFromEmail } from "../notify/slack.js";
import { renderIncidentEmail } from "../notify/templates.js";

/** Max one message per incident per hour per channel (docs/06 §Worker jobs). */
export const DEBOUNCE_MS = 60 * 60_000;

/**
 * `notify`: email owners/admins and, on plans with Slack, post to the app's Slack webhook
 * about an incident event; each channel debounced separately (M3.7, M5.5).
 */
export async function handleNotify(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.notify>,
): Promise<{ sent: number; slack?: boolean; skipped?: string }> {
  const scope = { orgId: job.orgId };
  const now = deps.now();
  const ctx = await withOrg(deps.db, scope, async (tx) => {
    const incident = await getIncident(tx, job.incidentId);
    return {
      incident,
      app: await getApp(tx, incident.appId),
      settings: await getAppSettings(tx, incident.appId),
      plan: (await getOrgBilling(tx, job.orgId, now)).plan,
      lastEmail: await lastNotification(tx, incident.id, "email"),
      lastSlack: await lastNotification(tx, incident.id, "slack"),
    };
  });
  const fresh = (last: { sentAt: Date } | null) =>
    !last || now.getTime() - last.sentAt.getTime() >= DEBOUNCE_MS;
  const link = `${deps.dashboardOrigin}/incidents/${ctx.incident.id}`;
  const record = (channel: string, recipient: string) =>
    withOrg(deps.db, scope, (tx) =>
      recordNotification(tx, {
        orgId: job.orgId,
        incidentId: job.incidentId,
        channel,
        kind: job.kind,
        recipient,
        now,
      }),
    );

  let slack = false;
  const hook = ctx.settings.notifications.slackWebhookUrl;
  if (hook && PLAN_LIMITS[ctx.plan].slack && fresh(ctx.lastSlack) && deps.slack) {
    const msg = renderIncidentEmail(job.kind, ctx.incident, ctx.app.name, deps.dashboardOrigin, "");
    try {
      await deps.slack.send(hook, slackTextFromEmail(msg, link));
      await record("slack", "webhook");
      slack = true;
    } catch (err) {
      // a broken webhook must not stop email
      deps.log.warn("slack notification failed", {
        incidentId: job.incidentId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!ctx.settings.notifications.email) return { sent: 0, slack, skipped: "email disabled" };
  if (!fresh(ctx.lastEmail)) return { sent: 0, slack, skipped: "debounced" };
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
  await record("email", recipients.map((r) => r.email).join(","));
  return { sent, slack };
}
