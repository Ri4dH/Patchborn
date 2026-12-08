import { asc, sql } from "drizzle-orm";
import type { Tx } from "./client.js";
import type { StoredEvent } from "./event-store.js";
import { project } from "./projections/index.js";
import { domainEvents, fixAttempts, incidents, virtualPatches } from "./schema/index.js";

/**
 * Rebuilds the event-sourced projections from `domain_events` (docs/06). Inside withOrg it
 * rebuilds one tenant; config versions are not touched.
 */
export async function rebuildProjections(tx: Tx): Promise<number> {
  await tx.delete(fixAttempts);
  await tx.delete(incidents);
  await tx.delete(virtualPatches);
  const events = await tx
    .select()
    .from(domainEvents)
    .orderBy(
      asc(domainEvents.createdAt),
      sql`CASE ${domainEvents.streamType} WHEN 'incident' THEN 0 WHEN 'virtual_patch' THEN 1 ELSE 2 END`,
      asc(domainEvents.version),
    );
  for (const e of events) await project(tx, e as StoredEvent, true);
  return events.length;
}
