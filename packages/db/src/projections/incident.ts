import { type IncidentEventType, type IncidentStatus, nextIncidentStatus } from "@patchborn/shared";
import { DomainEventPayloads } from "@patchborn/shared/schemas";
import { eq } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import type { StoredEvent } from "../event-store.js";
import { fixAttempts, incidents } from "../schema/index.js";

/** Applies an incident-stream event to `incidents` (and `fix_attempts` rows it owns). */
export async function projectIncident(tx: Tx, e: StoredEvent): Promise<void> {
  const type = e.type as IncidentEventType;
  if (type === "IncidentOpened") {
    const p = DomainEventPayloads.IncidentOpened.parse(e.payload);
    nextIncidentStatus(null, type);
    await tx.insert(incidents).values({
      id: e.streamId,
      orgId: e.orgId,
      appId: p.appId,
      environmentId: p.environmentId,
      fingerprint: p.fingerprint,
      detector: p.detector,
      severity: p.severity,
      status: "open",
      origin: p.origin,
      route: p.route,
      sink: p.sink,
      appFrame: p.appFrame,
      firstSeen: e.createdAt,
      lastSeen: e.createdAt,
      version: e.version,
      updatedAt: e.createdAt,
    });
    return;
  }

  const [row] = await tx.select().from(incidents).where(eq(incidents.id, e.streamId));
  if (!row) throw new NotFoundError(`incident ${e.streamId}`);
  const status = nextIncidentStatus(row.status as IncidentStatus, type);
  const set: Partial<typeof incidents.$inferInsert> = {
    status,
    version: e.version,
    updatedAt: e.createdAt,
  };

  switch (type) {
    case "DetectionRecorded": {
      const p = DomainEventPayloads.DetectionRecorded.parse(e.payload);
      set.detectionCount = row.detectionCount + p.count;
      set.blockedCount = row.blockedCount + p.blocked;
      const last = new Date(p.lastSeen);
      set.lastSeen = last > row.lastSeen ? last : row.lastSeen;
      break;
    }
    case "IncidentIgnored":
      set.ignoredReason = DomainEventPayloads.IncidentIgnored.parse(e.payload).reason;
      break;
    case "FixAttemptStarted": {
      const p = DomainEventPayloads.FixAttemptStarted.parse(e.payload);
      set.currentFixAttemptId = p.fixAttemptId;
      set.fixAttempts = p.attemptNo;
      set.needsHumanReason = null;
      await tx.insert(fixAttempts).values({
        id: p.fixAttemptId,
        orgId: e.orgId,
        incidentId: e.streamId,
        attemptNo: p.attemptNo,
        status: "running",
        startedAt: e.createdAt,
        version: 0,
      });
      break;
    }
    case "FixAttemptFailed": {
      const p = DomainEventPayloads.FixAttemptFailed.parse(e.payload);
      await tx
        .update(fixAttempts)
        .set({
          status: "failed",
          failureReason: p.reason,
          failureDetail: p.detail,
          finishedAt: e.createdAt,
        })
        .where(eq(fixAttempts.id, p.fixAttemptId));
      break;
    }
    case "NeedsHuman":
      set.needsHumanReason = DomainEventPayloads.NeedsHuman.parse(e.payload).reason;
      break;
    case "PullRequestOpened": {
      const p = DomainEventPayloads.PullRequestOpened.parse(e.payload);
      set.prUrl = p.prUrl;
      set.prNumber = p.prNumber;
      await tx
        .update(fixAttempts)
        .set({ status: "pr_opened", prNumber: p.prNumber, finishedAt: e.createdAt })
        .where(eq(fixAttempts.id, p.fixAttemptId));
      break;
    }
    case "PullRequestMerged":
      set.mergeCommitSha = DomainEventPayloads.PullRequestMerged.parse(e.payload).mergeCommitSha;
      break;
    case "PullRequestClosed":
      set.autoFixPaused = true; // respect the human's decision (docs/06)
      break;
    case "IncidentReopened":
      set.currentFixAttemptId = null;
      set.autoFixPaused = false;
      break;
    default:
      break; // FixDeployed, FixIneffective, IncidentResolved: status only
  }
  await tx.update(incidents).set(set).where(eq(incidents.id, e.streamId));
}
