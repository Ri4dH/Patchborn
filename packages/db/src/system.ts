/**
 * Cross-tenant operations that run as the owner role (withSystem). Each one is narrow and
 * documented; nothing here reads tenant data on behalf of a user (docs/09 T7).
 */
import { newId } from "@patchborn/shared";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { type Db, type Tx, withSystem } from "./client.js";
import {
  accounts,
  adminAuditLog,
  apps,
  deletedAgentSessions,
  domainEvents,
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

/** Longest detection retention configured across an org's apps (7/30/90 days). */
export async function orgRetentionDays(tx: Tx, orgId: string): Promise<number> {
  const rows = await tx.select({ settings: apps.settings }).from(apps).where(eq(apps.orgId, orgId));
  const days = rows
    .map((r) => Number((r.settings as { retentionDays?: unknown }).retentionDays ?? 7))
    .filter((d) => [7, 30, 90].includes(d));
  return days.length ? Math.max(...days) : 7;
}

/** Agent session ids (from FixSessionCreated events) created before `cutoff` and not yet deleted. */
export async function agentSessionsCreatedBefore(
  tx: Tx,
  cutoff: Date,
  limit = 200,
): Promise<string[]> {
  const res = await tx.execute(sql`
    SELECT DISTINCT e.payload->>'sessionId' AS session_id
    FROM ${domainEvents} e
    WHERE e.type = 'FixSessionCreated' AND e.created_at < ${cutoff}
      AND NOT EXISTS (SELECT 1 FROM ${deletedAgentSessions} d WHERE d.session_id = e.payload->>'sessionId')
    LIMIT ${limit}`);
  return (res.rows as { session_id: string | null }[])
    .map((r) => r.session_id)
    .filter((s): s is string => !!s);
}

export async function markAgentSessionDeleted(tx: Tx, sessionId: string): Promise<void> {
  await tx.insert(deletedAgentSessions).values({ sessionId }).onConflictDoNothing();
}

/** Org of a Stripe customer (webhooks arrive before any org scope is known). */
export async function orgIdByStripeCustomer(tx: Tx, customerId: string): Promise<string | null> {
  const [r] = await tx
    .select({ id: orgs.id })
    .from(orgs)
    .where(eq(orgs.stripeCustomerId, customerId));
  return r?.id ?? null;
}

/** Plan of an org, for jobs that run outside an org scope (retention). */
export async function orgPlan(tx: Tx, orgId: string): Promise<string> {
  const [r] = await tx.select({ plan: orgs.plan }).from(orgs).where(eq(orgs.id, orgId));
  return r?.plan ?? "free";
}

/** True when the org already has a Stripe customer (webhook org hints are then ignored). */
export async function orgHasStripeCustomer(tx: Tx, orgId: string): Promise<boolean> {
  const [r] = await tx.select({ c: orgs.stripeCustomerId }).from(orgs).where(eq(orgs.id, orgId));
  return Boolean(r?.c);
}

export async function orgName(tx: Tx, orgId: string): Promise<string | null> {
  const [r] = await tx.select({ name: orgs.name }).from(orgs).where(eq(orgs.id, orgId));
  return r?.name ?? null;
}

/**
 * Audit sink for GitHub App installation token mints (docs/09 T8). Fire-and-forget: the
 * write runs in the background and failures are reported to stderr, never to the caller.
 */
export function auditTokenMint(db: Db, actor: string): (m: { installationId: number }) => void {
  return (m) => {
    withSystem(db, (tx) =>
      auditAdminAction(tx, actor, "github.token_minted", { ...m } as Record<string, unknown>),
    ).catch((err: unknown) => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "token mint audit failed",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    });
  };
}

/** Instance metadata is kept 30 days after its last heartbeat (docs/09 §Data inventory). */
export const INSTANCE_RETENTION_DAYS = 30;

export async function deleteStaleInstances(tx: Tx, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - INSTANCE_RETENTION_DAYS * 86_400_000);
  const res = await tx.execute(sql`DELETE FROM instances WHERE last_heartbeat_at < ${cutoff}`);
  return res.rowCount ?? 0;
}

/** Staging environments opted in to self-attack, across orgs (weekly sweep, docs/08). */
export async function selfAttackEnvironments(
  tx: Tx,
): Promise<{ orgId: string; environmentId: string }[]> {
  const res = await tx.execute(
    sql`SELECT org_id, id FROM environments WHERE name = 'staging' AND base_url IS NOT NULL AND (self_attack->>'enabled')::boolean IS TRUE`,
  );
  return (res.rows as { org_id: string; id: string }[]).map((r) => ({
    orgId: r.org_id,
    environmentId: r.id,
  }));
}

/** Org of a Slack workspace (interactivity arrives before any org scope is known). */
export async function orgIdBySlackTeam(tx: Tx, teamId: string): Promise<string | null> {
  const res = await tx.execute(
    sql`SELECT org_id FROM slack_installations WHERE team_id = ${teamId} LIMIT 1`,
  );
  return (res.rows[0] as { org_id?: string } | undefined)?.org_id ?? null;
}
