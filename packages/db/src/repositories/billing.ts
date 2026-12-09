import { billingPeriodStart, type Plan, planOf } from "@patchborn/shared";
import { and, count, eq, gte, isNotNull, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import { apps, fixAttempts, incidents, orgs } from "../schema/index.js";

export interface OrgBilling {
  orgId: string;
  plan: Plan;
  status: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  periodStart: Date;
  periodEnd: Date | null;
}

/** The current org's billing state (RLS: only the org in scope). */
export async function getOrgBilling(tx: Tx, orgId: string, now: Date): Promise<OrgBilling> {
  const [o] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
  if (!o) throw new NotFoundError(`org ${orgId}`);
  const plan = planOf(o.plan);
  return {
    orgId: o.id,
    plan,
    status: o.billingStatus,
    stripeCustomerId: o.stripeCustomerId,
    stripeSubscriptionId: o.stripeSubscriptionId,
    periodStart: billingPeriodStart(now, plan === "free" ? null : o.currentPeriodStart),
    periodEnd: plan === "free" ? null : o.currentPeriodEnd,
  };
}

/** Applies a verified Stripe subscription state to the org. */
export async function setOrgBilling(
  tx: Tx,
  orgId: string,
  b: {
    plan?: Plan;
    status?: string;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string | null;
    currentPeriodStart?: Date | null;
    currentPeriodEnd?: Date | null;
  },
): Promise<void> {
  const set: Partial<typeof orgs.$inferInsert> = {};
  if (b.plan) set.plan = b.plan;
  if (b.status) set.billingStatus = b.status;
  if (b.stripeCustomerId) set.stripeCustomerId = b.stripeCustomerId;
  if (b.stripeSubscriptionId !== undefined) set.stripeSubscriptionId = b.stripeSubscriptionId;
  if (b.currentPeriodStart !== undefined) set.currentPeriodStart = b.currentPeriodStart;
  if (b.currentPeriodEnd !== undefined) set.currentPeriodEnd = b.currentPeriodEnd;
  if (Object.keys(set).length > 0) await tx.update(orgs).set(set).where(eq(orgs.id, orgId));
}

export async function countApps(tx: Tx, orgId: string): Promise<number> {
  const [r] = await tx.select({ n: count() }).from(apps).where(eq(apps.orgId, orgId));
  return r?.n ?? 0;
}

/** Fix PRs opened since `since` (docs/06 §Plan enforcement), for one app or the whole org. */
export async function countFixPrsSince(
  tx: Tx,
  orgId: string,
  since: Date,
  appId?: string,
): Promise<number> {
  const [r] = await tx
    .select({ n: count() })
    .from(fixAttempts)
    .innerJoin(incidents, eq(incidents.id, fixAttempts.incidentId))
    .where(
      and(
        eq(fixAttempts.orgId, orgId),
        isNotNull(fixAttempts.prNumber),
        gte(fixAttempts.finishedAt, since),
        ...(appId ? [eq(incidents.appId, appId)] : []),
      ),
    );
  return r?.n ?? 0;
}

/** Fix PRs per app this period (usage view). */
export async function fixPrsByApp(
  tx: Tx,
  orgId: string,
  since: Date,
): Promise<Record<string, number>> {
  const rows = await tx
    .select({ appId: incidents.appId, n: sql<number>`count(*)::int` })
    .from(fixAttempts)
    .innerJoin(incidents, eq(incidents.id, fixAttempts.incidentId))
    .where(
      and(
        eq(fixAttempts.orgId, orgId),
        isNotNull(fixAttempts.prNumber),
        gte(fixAttempts.finishedAt, since),
      ),
    )
    .groupBy(incidents.appId);
  return Object.fromEntries(rows.map((r) => [r.appId, r.n]));
}
