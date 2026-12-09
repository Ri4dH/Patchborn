import type { IncidentStatus } from "@patchborn/shared";
import { and, asc, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import { domainEvents, fixAttempts, incidents, virtualPatches } from "../schema/index.js";

export type IncidentRow = typeof incidents.$inferSelect;
export type FixAttemptRow = typeof fixAttempts.$inferSelect;
export type VirtualPatchRow = typeof virtualPatches.$inferSelect;

export interface IncidentFilter {
  appId: string;
  environmentId?: string;
  status?: IncidentStatus[];
  limit?: number;
}

export async function listIncidents(tx: Tx, f: IncidentFilter): Promise<IncidentRow[]> {
  const conds = [eq(incidents.appId, f.appId)];
  if (f.environmentId) conds.push(eq(incidents.environmentId, f.environmentId));
  if (f.status && f.status.length > 0) conds.push(inArray(incidents.status, f.status));
  return tx
    .select()
    .from(incidents)
    .where(and(...conds))
    .orderBy(desc(incidents.lastSeen))
    .limit(f.limit ?? 100);
}

export async function getIncident(tx: Tx, incidentId: string): Promise<IncidentRow> {
  const [row] = await tx.select().from(incidents).where(eq(incidents.id, incidentId));
  if (!row) throw new NotFoundError(`incident ${incidentId}`);
  return row;
}

/** The non-resolved, non-ignored incident for a fingerprint, if any. */
export async function findActiveIncident(
  tx: Tx,
  environmentId: string,
  fingerprint: string,
): Promise<IncidentRow | null> {
  const [row] = await tx
    .select()
    .from(incidents)
    .where(
      and(
        eq(incidents.environmentId, environmentId),
        eq(incidents.fingerprint, fingerprint),
        notInArray(incidents.status, ["resolved", "ignored"]),
      ),
    );
  return row ?? null;
}

/** The most recent incident for a fingerprint regardless of status (reopen / ignore rules). */
export async function findLatestIncident(
  tx: Tx,
  environmentId: string,
  fingerprint: string,
): Promise<IncidentRow | null> {
  const [row] = await tx
    .select()
    .from(incidents)
    .where(and(eq(incidents.environmentId, environmentId), eq(incidents.fingerprint, fingerprint)))
    .orderBy(desc(incidents.firstSeen))
    .limit(1);
  return row ?? null;
}

export async function listIncidentsByStatus(
  tx: Tx,
  status: IncidentStatus,
): Promise<IncidentRow[]> {
  return tx.select().from(incidents).where(eq(incidents.status, status));
}

export async function listFixAttempts(tx: Tx, incidentId: string): Promise<FixAttemptRow[]> {
  return tx
    .select()
    .from(fixAttempts)
    .where(eq(fixAttempts.incidentId, incidentId))
    .orderBy(asc(fixAttempts.attemptNo));
}

/** Timeline: the incident's own events plus its fix-attempt and virtual-patch streams. */
export async function incidentTimeline(tx: Tx, incidentId: string) {
  const incident = await getIncident(tx, incidentId);
  const attempts = await listFixAttempts(tx, incidentId);
  // virtual patches are keyed by (environment, fingerprint), which survives projection rebuilds
  const vps = await tx
    .select({ id: virtualPatches.id })
    .from(virtualPatches)
    .where(
      and(
        eq(virtualPatches.environmentId, incident.environmentId),
        eq(virtualPatches.fingerprint, incident.fingerprint),
      ),
    );
  const streams = [
    and(eq(domainEvents.streamType, "incident"), eq(domainEvents.streamId, incidentId)),
    ...attempts.map((a) =>
      and(eq(domainEvents.streamType, "fix_attempt"), eq(domainEvents.streamId, a.id)),
    ),
    ...vps.map((v) =>
      and(eq(domainEvents.streamType, "virtual_patch"), eq(domainEvents.streamId, v.id)),
    ),
  ];
  return tx
    .select()
    .from(domainEvents)
    .where(or(...streams))
    .orderBy(asc(domainEvents.createdAt), asc(domainEvents.version));
}

export async function listActiveVirtualPatches(
  tx: Tx,
  environmentId: string,
): Promise<VirtualPatchRow[]> {
  return tx
    .select()
    .from(virtualPatches)
    .where(
      and(eq(virtualPatches.environmentId, environmentId), eq(virtualPatches.status, "active")),
    )
    .orderBy(asc(virtualPatches.createdAt));
}

/** Virtual patch for a fingerprint (any status), used to re-activate on reopen. */
export async function findVirtualPatch(
  tx: Tx,
  environmentId: string,
  fingerprint: string,
): Promise<VirtualPatchRow | null> {
  const [row] = await tx
    .select()
    .from(virtualPatches)
    .where(
      and(
        eq(virtualPatches.environmentId, environmentId),
        eq(virtualPatches.fingerprint, fingerprint),
      ),
    )
    .orderBy(desc(virtualPatches.createdAt))
    .limit(1);
  return row ?? null;
}

/** Counts per status for the overview page. */
export async function incidentCounts(tx: Tx, appId: string) {
  return tx
    .select({
      status: incidents.status,
      severity: incidents.severity,
      n: sql<number>`count(*)::int`,
    })
    .from(incidents)
    .where(eq(incidents.appId, appId))
    .groupBy(incidents.status, incidents.severity);
}

/** Fix attempts currently running for an app (settings.maxConcurrentFixes, docs/02 F6). */
export async function countRunningFixes(tx: Tx, appId: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(fixAttempts)
    .innerJoin(incidents, eq(incidents.id, fixAttempts.incidentId))
    .where(and(eq(incidents.appId, appId), eq(fixAttempts.status, "running")));
  return r?.n ?? 0;
}
