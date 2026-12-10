import {
  appendEvents,
  type DetectionRow,
  findActiveIncident,
  findLatestIncident,
  findVirtualPatch,
  getAppSettings,
  getEnvironment,
  listUngroupedDetections,
  markDetectionsGrouped,
  type NewDomainEvent,
  type Tx,
  withOrg,
} from "@patchborn/db";
import { type JobPayload, QUEUES } from "@patchborn/jobs";
import type { DetectorId } from "@patchborn/shared";
import { newId, routeKey, SEVERITIES, type Severity } from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";

const SAMPLE_IDS = 20;

function worstSeverity(rows: DetectionRow[]): Severity {
  let best = SEVERITIES.length - 1;
  for (const r of rows) best = Math.min(best, SEVERITIES.indexOf(r.severity as Severity));
  return SEVERITIES[Math.max(0, best)] as Severity;
}

function recorded(rows: DetectionRow[]): NewDomainEvent {
  const last = new Date(Math.max(...rows.map((r) => r.occurredAt.getTime())));
  return {
    type: "DetectionRecorded",
    payload: {
      count: rows.length,
      blocked: rows.filter((r) => r.decision === "blocked").length,
      lastSeen: last.toISOString(),
      sampleDetectionIds: rows.slice(-SAMPLE_IDS).map((r) => r.id),
    },
  };
}

/** Outcome of grouping one fingerprint, for follow-up jobs. */
export interface GroupOutcome {
  fingerprint: string;
  incidentId: string;
  kind: "opened" | "recorded" | "reopened" | "ineffective" | "suppressed";
  virtualPatch: boolean;
}

async function activateVirtualPatch(
  tx: Tx,
  orgId: string,
  environmentId: string,
  fingerprint: string,
  reason: string,
): Promise<void> {
  const existing = await findVirtualPatch(tx, environmentId, fingerprint);
  if (existing?.status === "active") return;
  await appendEvents(tx, {
    orgId,
    streamType: "virtual_patch",
    streamId: existing?.id ?? newId("vp"),
    expectedVersion: existing?.version ?? 0,
    actor: "system",
    events: [{ type: "VirtualPatchActivated", payload: { environmentId, fingerprint, reason } }],
  });
}

async function groupFingerprint(
  tx: Tx,
  orgId: string,
  environmentId: string,
  appId: string,
  autoShield: boolean,
  rows: DetectionRow[],
): Promise<GroupOutcome> {
  const first = rows[0] as DetectionRow;
  const fingerprint = first.fingerprint;
  const active = await findActiveIncident(tx, environmentId, fingerprint);
  const append = (incidentId: string, expectedVersion: number, events: NewDomainEvent[]) =>
    appendEvents(tx, {
      orgId,
      streamType: "incident",
      streamId: incidentId,
      expectedVersion,
      actor: "system",
      events,
    });

  if (active) {
    if (active.status === "verifying") {
      await append(active.id, active.version, [
        { type: "FixIneffective", payload: { detectionId: first.id } },
        recorded(rows),
      ]);
      return { fingerprint, incidentId: active.id, kind: "ineffective", virtualPatch: false };
    }
    await append(active.id, active.version, [recorded(rows)]);
    return { fingerprint, incidentId: active.id, kind: "recorded", virtualPatch: false };
  }

  const latest = await findLatestIncident(tx, environmentId, fingerprint);
  if (latest?.status === "ignored") {
    // marked as a false positive: suppress the fingerprint (docs/02 F6 ignore rules)
    return { fingerprint, incidentId: latest.id, kind: "suppressed", virtualPatch: false };
  }
  if (latest?.status === "resolved") {
    await append(latest.id, latest.version, [
      { type: "IncidentReopened", payload: { detectionId: first.id } },
      recorded(rows),
    ]);
    await activateVirtualPatch(
      tx,
      orgId,
      environmentId,
      fingerprint,
      "regression: incident reopened",
    );
    return { fingerprint, incidentId: latest.id, kind: "reopened", virtualPatch: true };
  }

  const incidentId = newId("inc");
  const route = first.route as { method?: string; template?: string | null };
  await append(incidentId, 0, [
    {
      type: "IncidentOpened",
      payload: {
        appId,
        environmentId,
        fingerprint,
        detector: first.detector as DetectorId,
        severity: worstSeverity(rows),
        route: route.method ? routeKey(route.method, route.template ?? null) : null,
        sink: first.sink,
        appFrame: (first.appFrame as never) ?? null,
        origin: first.probeRunId ? "self_attack" : "production",
        firstDetectionId: first.id,
      },
    },
    recorded(rows),
  ]);
  if (autoShield) await activateVirtualPatch(tx, orgId, environmentId, fingerprint, "auto-shield");
  return { fingerprint, incidentId, kind: "opened", virtualPatch: autoShield };
}

/**
 * `detections.group` (docs/03 §Incident flow, docs/06): ungrouped detections of one
 * environment → incident events per fingerprint (+ auto-shield virtual patch, which bumps the
 * config version so SDKs block within one heartbeat).
 */
export async function handleGroup(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.group>,
): Promise<GroupOutcome[]> {
  const outcomes = await withOrg(deps.db, { orgId: job.orgId }, async (tx) => {
    const env = await getEnvironment(tx, job.environmentId);
    const settings = await getAppSettings(tx, env.appId);
    const rows = await listUngroupedDetections(tx, job.environmentId);
    const byFingerprint = new Map<string, DetectionRow[]>();
    for (const r of rows)
      byFingerprint.set(r.fingerprint, [...(byFingerprint.get(r.fingerprint) ?? []), r]);
    const out: GroupOutcome[] = [];
    for (const group of byFingerprint.values()) {
      const o = await groupFingerprint(
        tx,
        job.orgId,
        job.environmentId,
        env.appId,
        settings.autoShield,
        group,
      );
      await markDetectionsGrouped(
        tx,
        group.map((r) => ({ id: r.id, incidentId: o.incidentId })),
        deps.now(),
      );
      out.push(o);
    }
    return { out, more: rows.length >= 1000 };
  });

  for (const o of outcomes.out) {
    if (o.kind === "opened" || o.kind === "reopened") {
      await deps.jobs.send(QUEUES.notify, {
        orgId: job.orgId,
        incidentId: o.incidentId,
        kind: "incident_opened",
      });
      await deps.jobs.send(
        QUEUES.fixStart,
        { orgId: job.orgId, incidentId: o.incidentId, manual: false },
        { singletonKey: o.incidentId }, // stately queue: one job per incident
      );
    }
  }
  if (outcomes.more) await deps.jobs.send(QUEUES.group, job, { singletonKey: job.environmentId });
  if (outcomes.out.length > 0)
    deps.log.info("grouped detections", {
      orgId: job.orgId,
      environmentId: job.environmentId,
      fingerprints: outcomes.out.length,
    });
  return outcomes.out;
}
