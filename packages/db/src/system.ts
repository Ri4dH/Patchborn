/**
 * Cross-tenant operations that run as the owner role (withSystem). Each one is narrow and
 * documented; nothing here reads tenant data on behalf of a user (docs/09 T7).
 */
import { newId } from "@patchborn/shared";
import { asc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "./client.js";
import {
  accounts,
  adminAuditLog,
  apps,
  environments,
  incidents,
  memberships,
  orgs,
  platformSettings,
  users,
  webhookDeliveries,
} from "./schema/index.js";

const KILL_SWITCH = "global_kill_switch";

/** Global kill switch: forces every SDK config to `off` (docs/06). */
export async function getGlobalKillSwitch(tx: Tx): Promise<boolean> {
  const [row] = await tx
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, KILL_SWITCH));
  return (row?.value as { enabled?: boolean } | undefined)?.enabled === true;
}

/** Appends an admin audit entry (who did what, when). */
export async function auditAdminAction(
  tx: Tx,
  actor: string,
  action: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.insert(adminAuditLog).values({ id: newId("evt"), actor, action, payload });
}

export async function listAdminAudit(tx: Tx, limit = 50) {
  return tx.select().from(adminAuditLog).orderBy(sql`${adminAuditLog.createdAt} desc`).limit(limit);
}

export async function setGlobalKillSwitch(tx: Tx, enabled: boolean, actor: string): Promise<void> {
  await tx
    .insert(platformSettings)
    .values({ key: KILL_SWITCH, value: { enabled }, updatedBy: actor })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value: { enabled }, updatedBy: actor, updatedAt: sql`now()` },
    });
  // every SDK must see the change on its next heartbeat
  await tx.update(environments).set({ configVersion: sql`${environments.configVersion} + 1` });
}

/** Records a webhook delivery id; false when it was already processed (idempotency). */
export async function claimWebhookDelivery(tx: Tx, id: string, source: string): Promise<boolean> {
  const rows = await tx
    .insert(webhookDeliveries)
    .values({ id, source })
    .onConflictDoNothing()
    .returning({ id: webhookDeliveries.id });
  return rows.length === 1;
}

/** Environments that have ungrouped detections (grouper scheduling). */
export async function environmentsWithUngrouped(
  tx: Tx,
): Promise<{ orgId: string; environmentId: string }[]> {
  const res = await tx.execute(
    sql`SELECT DISTINCT org_id, environment_id FROM detections WHERE grouped_at IS NULL LIMIT 1000`,
  );
  return (res.rows as { org_id: string; environment_id: string }[]).map((r) => ({
    orgId: r.org_id,
    environmentId: r.environment_id,
  }));
}

/** Every org id (cron jobs fan out per org, then work inside withOrg). */
export async function listOrgIds(tx: Tx): Promise<string[]> {
  return (await tx.select({ id: orgs.id }).from(orgs).orderBy(asc(orgs.id))).map((r) => r.id);
}

/** Email recipients for an org's notifications (owners and admins). */
export async function orgNotificationRecipients(
  tx: Tx,
  orgId: string,
): Promise<{ email: string; name: string }[]> {
  return tx
    .select({ email: users.email, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      sql`${memberships.orgId} = ${orgId} AND ${inArray(memberships.role, ["owner", "admin"])}`,
    );
}

/** Creates next months' detection partitions (retention cron). */
export async function ensureDetectionPartitions(tx: Tx, monthsAhead = 2): Promise<void> {
  await tx.execute(
    sql`SELECT ensure_detection_partition((now() + (n || ' month')::interval)::date) FROM generate_series(0, ${monthsAhead}) AS n`,
  );
}

/** Deletes detections older than each org's retention (per-plan; docs/09 data inventory). */
export async function deleteExpiredDetections(
  tx: Tx,
  orgId: string,
  retentionDays: number,
): Promise<number> {
  const res = await tx.execute(
    sql`DELETE FROM detections WHERE org_id = ${orgId} AND received_at < now() - make_interval(days => ${retentionDays})`,
  );
  return res.rowCount ?? 0;
}

/** The user's GitHub OAuth access token (Better Auth account), to verify installation access. */
export async function githubAccessTokenForUser(tx: Tx, userId: string): Promise<string | null> {
  const [row] = await tx
    .select({ token: accounts.accessToken })
    .from(accounts)
    .where(sql`${accounts.userId} = ${userId} AND ${accounts.providerId} = 'github'`)
    .limit(1);
  return row?.token ?? null;
}

/** Unlinks every app using an installation (installation deleted) or only the removed repos. */
export async function unlinkInstallation(
  tx: Tx,
  installationId: number,
  repoFullNames?: string[],
): Promise<number> {
  const where =
    repoFullNames === undefined
      ? sql`${apps.githubInstallationId} = ${installationId}`
      : sql`${apps.githubInstallationId} = ${installationId} AND ${inArray(apps.repoFullName, repoFullNames.length ? repoFullNames : [""])}`;
  const rows = await tx
    .update(apps)
    .set({ githubInstallationId: null, repoFullName: null, defaultBranch: null })
    .where(where)
    .returning({ id: apps.id });
  return rows.length;
}

/** Incident a Patchborn pull request belongs to (webhook routing). Returns ids only. */
export async function findIncidentByPullRequest(
  tx: Tx,
  repoFullName: string,
  prNumber: number,
): Promise<{ orgId: string; incidentId: string } | null> {
  const [row] = await tx
    .select({ orgId: incidents.orgId, incidentId: incidents.id })
    .from(incidents)
    .innerJoin(apps, eq(apps.id, incidents.appId))
    .where(sql`${apps.repoFullName} = ${repoFullName} AND ${incidents.prNumber} = ${prNumber}`)
    .limit(1);
  return row ?? null;
}
