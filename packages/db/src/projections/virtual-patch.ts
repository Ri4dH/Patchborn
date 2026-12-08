import { DomainEventPayloads } from "@patchborn/shared/schemas";
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import type { StoredEvent } from "../event-store.js";
import { environments, virtualPatches } from "../schema/index.js";

/** Bumps an environment's SdkConfig version (any config-relevant change). */
export async function bumpConfigVersion(tx: Tx, environmentId: string): Promise<void> {
  await tx
    .update(environments)
    .set({ configVersion: sql`${environments.configVersion} + 1` })
    .where(eq(environments.id, environmentId));
}

/**
 * Applies a virtual_patch-stream event and bumps the environment's config version so SDKs
 * pick the change up on their next heartbeat.
 */
export async function projectVirtualPatch(
  tx: Tx,
  e: StoredEvent,
  rebuilding: boolean,
): Promise<void> {
  if (e.type === "VirtualPatchActivated") {
    const p = DomainEventPayloads.VirtualPatchActivated.parse(e.payload);
    await tx
      .insert(virtualPatches)
      .values({
        id: e.streamId,
        orgId: e.orgId,
        environmentId: p.environmentId,
        fingerprint: p.fingerprint,
        status: "active",
        reason: p.reason,
        createdAt: e.createdAt,
        version: e.version,
      })
      .onConflictDoUpdate({
        target: virtualPatches.id,
        set: { status: "active", reason: p.reason, liftedAt: null, version: e.version },
      });
    if (!rebuilding) await bumpConfigVersion(tx, p.environmentId);
    return;
  }
  if (e.type === "VirtualPatchLifted") {
    const [row] = await tx
      .update(virtualPatches)
      .set({ status: "lifted", liftedAt: e.createdAt, version: e.version })
      .where(eq(virtualPatches.id, e.streamId))
      .returning({ environmentId: virtualPatches.environmentId });
    if (!row) throw new NotFoundError(`virtual patch ${e.streamId}`);
    if (!rebuilding) await bumpConfigVersion(tx, row.environmentId);
  }
}
