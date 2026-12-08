import type { DetectionEvent, HeartbeatRequest } from "@patchborn/shared/schemas";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { detections, instances, routes } from "../schema/index.js";

export type InstanceRow = typeof instances.$inferSelect;
export type DetectionRow = typeof detections.$inferSelect;

/** Upserts an SDK instance from a heartbeat. */
export async function upsertInstance(
  tx: Tx,
  args: { orgId: string; environmentId: string; heartbeat: HeartbeatRequest; now?: Date },
): Promise<void> {
  const h = args.heartbeat;
  const now = args.now ?? new Date();
  const values = {
    id: h.instanceId,
    orgId: args.orgId,
    environmentId: args.environmentId,
    hostnameHash: h.hostnameHash,
    nodeVersion: h.nodeVersion,
    sdkVersion: h.sdkVersion,
    gitSha: h.gitSha,
    mode: h.mode,
    frameworks: h.framework,
    libraries: h.libraries,
    configVersion: h.configVersion,
    counters: h.counters,
    uptimeSec: Math.floor(h.uptimeSec),
    lastHeartbeatAt: now,
  };
  const { id: _id, orgId: _o, environmentId: _e, ...update } = values;
  await tx
    .insert(instances)
    .values(values)
    .onConflictDoUpdate({ target: instances.id, set: update });
}

export async function listInstances(tx: Tx, environmentIds: string[]): Promise<InstanceRow[]> {
  if (environmentIds.length === 0) return [];
  return tx
    .select()
    .from(instances)
    .where(inArray(instances.environmentId, environmentIds))
    .orderBy(desc(instances.lastHeartbeatAt));
}

/** Records route observations (route map; templates and param names only, never values). */
export async function upsertRoutes(
  tx: Tx,
  args: {
    orgId: string;
    environmentId: string;
    routes: NonNullable<HeartbeatRequest["routes"]>;
    now?: Date;
  },
): Promise<void> {
  const now = args.now ?? new Date();
  for (const r of args.routes) {
    await tx
      .insert(routes)
      .values({
        orgId: args.orgId,
        environmentId: args.environmentId,
        method: r.method,
        template: r.template,
        paramNames: r.paramNames,
        lastSeen: now,
        hitCount: r.hits,
      })
      .onConflictDoUpdate({
        target: [routes.environmentId, routes.method, routes.template],
        set: {
          paramNames: r.paramNames,
          lastSeen: now,
          hitCount: sql`${routes.hitCount} + ${r.hits}`,
        },
      });
  }
}

export async function listRoutes(tx: Tx, environmentIds: string[]) {
  if (environmentIds.length === 0) return [];
  return tx
    .select()
    .from(routes)
    .where(inArray(routes.environmentId, environmentIds))
    .orderBy(asc(routes.template));
}

/**
 * Inserts validated, re-redacted detections. Duplicate ids (SDK retries) are ignored, so
 * ingest is idempotent per event id. Returns the ids actually inserted.
 */
export async function insertDetections(
  tx: Tx,
  args: { orgId: string; environmentId: string; instanceId: string; events: DetectionEvent[] },
): Promise<string[]> {
  if (args.events.length === 0) return [];
  const existing = await tx
    .select({ id: detections.id })
    .from(detections)
    .where(
      and(
        eq(detections.environmentId, args.environmentId),
        inArray(
          detections.id,
          args.events.map((e) => e.id),
        ),
      ),
    );
  const seen = new Set(existing.map((r) => r.id));
  const fresh = args.events.filter((e) => !seen.has(e.id));
  if (fresh.length === 0) return [];
  await tx.insert(detections).values(
    fresh.map((e) => ({
      id: e.id,
      orgId: args.orgId,
      environmentId: args.environmentId,
      instanceId: args.instanceId,
      fingerprint: e.fingerprint,
      detector: e.detector,
      decision: e.decision,
      reason: e.reason,
      severity: e.severity,
      confidence: e.confidence,
      virtualPatch: e.virtualPatch,
      sink: e.sink,
      route: e.route,
      input: e.input,
      operationSnippet: e.operationSnippet,
      appFrame: e.appFrame,
      appFrames: e.appFrames,
      gitSha: e.gitSha,
      ipHash: e.ipHash,
      userIdHash: e.userIdHash,
      probeRunId: e.probeRunId,
      occurredAt: new Date(e.at),
    })),
  );
  return fresh.map((e) => e.id);
}

/** Detections not yet grouped into incidents, oldest first. */
export async function listUngroupedDetections(
  tx: Tx,
  environmentId: string,
  limit = 1000,
): Promise<DetectionRow[]> {
  return tx
    .select()
    .from(detections)
    .where(and(eq(detections.environmentId, environmentId), isNull(detections.groupedAt)))
    .orderBy(asc(detections.occurredAt))
    .limit(limit);
}

export async function markDetectionsGrouped(
  tx: Tx,
  ids: { id: string; incidentId: string }[],
  now = new Date(),
): Promise<void> {
  for (const { id, incidentId } of ids) {
    await tx.update(detections).set({ groupedAt: now, incidentId }).where(eq(detections.id, id));
  }
}

export async function listIncidentDetections(
  tx: Tx,
  incidentId: string,
  limit = 20,
): Promise<DetectionRow[]> {
  return tx
    .select()
    .from(detections)
    .where(eq(detections.incidentId, incidentId))
    .orderBy(desc(detections.occurredAt))
    .limit(limit);
}

/** Detections for a fingerprint since a time (quiet-period checks). */
export async function countDetectionsSince(
  tx: Tx,
  environmentId: string,
  fingerprint: string,
  since: Date,
): Promise<number> {
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(detections)
    .where(
      and(
        eq(detections.environmentId, environmentId),
        eq(detections.fingerprint, fingerprint),
        sql`${detections.occurredAt} >= ${since}`,
      ),
    );
  return rows[0]?.n ?? 0;
}
