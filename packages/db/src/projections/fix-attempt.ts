import { DomainEventPayloads } from "@patchborn/shared/schemas";
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import type { StoredEvent } from "../event-store.js";
import { fixAttempts } from "../schema/index.js";

/** Applies a fix_attempt-stream event (the row is created by FixAttemptStarted). */
export async function projectFixAttempt(tx: Tx, e: StoredEvent): Promise<void> {
  const set: Partial<typeof fixAttempts.$inferInsert> = { version: e.version };
  switch (e.type) {
    case "FixSessionCreated": {
      const p = DomainEventPayloads.FixSessionCreated.parse(e.payload);
      set.sessionId = p.sessionId;
      set.agentVersion = String(p.agentVersion);
      break;
    }
    case "FixPatchProduced":
      set.patchSha256 = DomainEventPayloads.FixPatchProduced.parse(e.payload).patchSha256;
      break;
    case "FixCostRecorded": {
      const cost = DomainEventPayloads.FixCostRecorded.parse(e.payload).listCostUsd;
      await tx
        .update(fixAttempts)
        .set({ costUsd: sql`coalesce(${fixAttempts.costUsd}, 0) + ${cost}`, version: e.version })
        .where(eq(fixAttempts.id, e.streamId));
      return;
    }
    default:
      break; // FixPatchRejected, FixVerified, FixVerificationFailed: timeline only
  }
  await tx.update(fixAttempts).set(set).where(eq(fixAttempts.id, e.streamId));
}
