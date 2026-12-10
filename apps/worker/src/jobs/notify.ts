import {
  getApp,
  getAppSettings,
  getIncident,
  getOrgBilling,
  getSlackInstallation,
  lastNotification,
  recordNotification,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import type { JobPayload, QUEUES } from "@patchborn/jobs";
import { limitsFor } from "@patchborn/shared";
import { decryptSecret, incidentBlocks } from "@patchborn/slack";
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
      installation: await getSlackInstallation(tx, job.orgId),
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
  if (limitsFor(ctx.plan, deps.billingEnabled === true).slack && fresh(ctx.lastSlack)) {
    const msg = renderIncidentEmail(job.kind, ctx.incident, ctx.app.name, deps.dashboardOrigin, "");
    try {
      if (ctx.installation && deps.slackApp) {
        // the Slack app: same words plus buttons (ignore / retry fix from Slack, M6.6)
        const body = msg.text.split("\n\nDetails:")[0] ?? msg.text;
        const canRetryFix = ctx.incident.status === "open" || ctx.incident.status === "needs_human";
        await deps.slackApp.api.postMessage(
          decryptSecret(ctx.installation.botTokenEnc, deps.slackApp.tokenKey),
          ctx.installation.channelId,
          msg.subject,
          incidentBlocks({
            subject: msg.subject,
            body,
            link,
            incidentId: ctx.incident.id,
            canRetryFix,
          }),
        );
        await record("slack", ctx.installation.channelId);
        slack = true;
      } else if (hook && deps.slack) {
        await deps.slack.send(hook, slackTextFromEmail(msg, link));
        await record("slack", "webhook");
        slack = true;
      }
    } catch (err) {
      // a broken Slack setup must not stop email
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
