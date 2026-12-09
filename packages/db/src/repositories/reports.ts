import {
  canTransition,
  DETECTOR_IDS,
  type DetectorId,
  type IncidentStatus,
  nextIncidentStatus,
  type Severity,
} from "@patchborn/shared";
import { MonthlyReport } from "@patchborn/shared/schemas";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import {
  apps,
  detections,
  domainEvents,
  environments,
  incidents,
  instances,
  monthlyReports,
  virtualPatches,
} from "../schema/index.js";

/** [start, end) of a "YYYY-MM" month in UTC. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

const HOUR = 3_600_000;

/**
 * Builds the monthly report of an app from detections, domain events and instances
 * (docs/02 F5). Statuses and virtual patches are replayed as of the month's end, so a report
 * generated later still describes that month. Runs inside the org's RLS scope.
 */
export async function buildMonthlyReport(
  tx: Tx,
  appId: string,
  month: string,
  now: Date,
): Promise<MonthlyReport> {
  const { start, end } = monthRange(month);
  const asOf = now < end ? now : end;
  const [app] = await tx.select().from(apps).where(eq(apps.id, appId));
  if (!app) throw new NotFoundError(`app ${appId}`);
  const envs = await tx.select().from(environments).where(eq(environments.appId, appId));
  const envIds = envs.map((e) => e.id);

  // attacks by detector and decision
  const byDetector = Object.fromEntries(
    DETECTOR_IDS.map((d) => [d, { total: 0, blocked: 0 }]),
  ) as Record<DetectorId, { total: number; blocked: number }>;
  if (envIds.length > 0) {
    const rows = await tx
      .select({
        detector: detections.detector,
        decision: detections.decision,
        n: sql<number>`count(*)::int`,
      })
      .from(detections)
      .where(
        and(
          inArray(detections.environmentId, envIds),
          gte(detections.receivedAt, start),
          lt(detections.receivedAt, end),
        ),
      )
      .groupBy(detections.detector, detections.decision);
    for (const r of rows) {
      const slot = byDetector[r.detector as DetectorId];
      if (!slot) continue;
      slot.total += r.n;
      if (r.decision === "blocked") slot.blocked += r.n;
    }
  }
  const attacks = Object.values(byDetector).reduce(
    (a, d) => ({ total: a.total + d.total, blocked: a.blocked + d.blocked }),
    { total: 0, blocked: 0 },
  );

  // incidents: replay their event streams up to the month's end
  const incs = await tx.select().from(incidents).where(eq(incidents.appId, appId));
  const events = incs.length
    ? await tx
        .select({
          streamId: domainEvents.streamId,
          type: domainEvents.type,
          createdAt: domainEvents.createdAt,
        })
        .from(domainEvents)
        .where(
          and(
            eq(domainEvents.streamType, "incident"),
            inArray(
              domainEvents.streamId,
              incs.map((i) => i.id),
            ),
            lt(domainEvents.createdAt, end),
          ),
        )
        .orderBy(asc(domainEvents.createdAt), asc(domainEvents.version))
    : [];
  const inMonth = (d: Date) => d >= start && d < end;
  const state = new Map<string, { status: IncidentStatus | null; openedAt: Date | null }>();
  let opened = 0;
  let resolved = 0;
  let prsOpened = 0;
  let prsMerged = 0;
  const fixHours: number[] = [];
  for (const e of events) {
    const s = state.get(e.streamId) ?? { status: null, openedAt: null };
    const type = e.type as Parameters<typeof canTransition>[1];
    if (canTransition(s.status, type)) s.status = nextIncidentStatus(s.status, type);
    if (e.type === "IncidentOpened") {
      s.openedAt = e.createdAt;
      if (inMonth(e.createdAt)) opened++;
    }
    if (e.type === "IncidentResolved" && inMonth(e.createdAt)) {
      resolved++;
      if (s.openedAt) fixHours.push((e.createdAt.getTime() - s.openedAt.getTime()) / HOUR);
    }
    if (e.type === "PullRequestOpened" && inMonth(e.createdAt)) prsOpened++;
    if (e.type === "PullRequestMerged" && inMonth(e.createdAt)) prsMerged++;
    state.set(e.streamId, s);
  }

  // virtual patches active at the month's end, by (environment, fingerprint)
  const vps = incs.length
    ? await tx.select().from(virtualPatches).where(inArray(virtualPatches.environmentId, envIds))
    : [];
  const vpEvents = vps.length
    ? await tx
        .select({ streamId: domainEvents.streamId, type: domainEvents.type })
        .from(domainEvents)
        .where(
          and(
            eq(domainEvents.streamType, "virtual_patch"),
            inArray(
              domainEvents.streamId,
              vps.map((v) => v.id),
            ),
            lt(domainEvents.createdAt, end),
          ),
        )
        .orderBy(asc(domainEvents.createdAt), asc(domainEvents.version))
    : [];
  const vpActive = new Map<string, boolean>();
  for (const e of vpEvents) {
    if (e.type === "VirtualPatchActivated") vpActive.set(e.streamId, true);
    if (e.type === "VirtualPatchLifted") vpActive.set(e.streamId, false);
  }
  const activeKeys = new Set(
    vps.filter((v) => vpActive.get(v.id)).map((v) => `${v.environmentId}:${v.fingerprint}`),
  );

  const openRisks = incs
    .map((i) => ({ i, s: state.get(i.id) }))
    .filter(({ s }) => s?.status && s.status !== "resolved" && s.status !== "ignored")
    .map(({ i, s }) => ({
      incidentId: i.id,
      detector: i.detector as DetectorId,
      severity: i.severity as Severity,
      route: i.route,
      status: s?.status as string,
      ageDays: Math.max(
        0,
        Math.floor((asOf.getTime() - (s?.openedAt ?? i.firstSeen).getTime()) / (24 * HOUR)),
      ),
      blockedByVirtualPatch: activeKeys.has(`${i.environmentId}:${i.fingerprint}`),
    }))
    .sort((a, b) => b.ageDays - a.ageDays);

  // coverage: instances that reported during the month
  const coverage = [];
  for (const env of envs) {
    const rows = await tx
      .select()
      .from(instances)
      .where(
        and(
          eq(instances.environmentId, env.id),
          gte(instances.lastHeartbeatAt, start),
          lt(instances.firstSeenAt, end),
        ),
      )
      .orderBy(sql`${instances.lastHeartbeatAt} desc`);
    coverage.push({
      environment: env.name,
      instancesReporting: rows.length,
      modes: (rows[0]?.mode as Record<string, string> | undefined) ?? null,
    });
  }

  return MonthlyReport.parse({
    appId,
    appName: app.name,
    month,
    generatedAt: now.toISOString(),
    preliminary: now < end,
    attacks: { ...attacks, byDetector },
    incidents: { opened, resolved, openAtEnd: openRisks.length },
    fixes: {
      prsOpened,
      prsMerged,
      meanTimeToFixHours: fixHours.length
        ? Math.round((fixHours.reduce((a, b) => a + b, 0) / fixHours.length) * 10) / 10
        : null,
    },
    openRisks,
    coverage,
  });
}

/** Stored (final) report, or null. */
export async function getMonthlyReport(
  tx: Tx,
  appId: string,
  month: string,
): Promise<MonthlyReport | null> {
  const [r] = await tx
    .select()
    .from(monthlyReports)
    .where(and(eq(monthlyReports.appId, appId), eq(monthlyReports.month, month)));
  return r ? MonthlyReport.parse(r.data) : null;
}

/** Freezes a finished month's report (idempotent: later runs replace it). */
export async function saveMonthlyReport(
  tx: Tx,
  orgId: string,
  report: MonthlyReport,
): Promise<void> {
  await tx
    .insert(monthlyReports)
    .values({ orgId, appId: report.appId, month: report.month, data: report })
    .onConflictDoUpdate({
      target: [monthlyReports.appId, monthlyReports.month],
      set: { data: report, generatedAt: sql`now()` },
    });
}
