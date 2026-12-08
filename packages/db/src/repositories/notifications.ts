import { newId } from "@patchborn/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Tx } from "../client.js";
import { notifications } from "../schema/index.js";

/** Last notification sent for an incident on a channel (debounce). */
export async function lastNotification(tx: Tx, incidentId: string, channel: string) {
  const [row] = await tx
    .select()
    .from(notifications)
    .where(and(eq(notifications.incidentId, incidentId), eq(notifications.channel, channel)))
    .orderBy(desc(notifications.sentAt))
    .limit(1);
  return row ?? null;
}

export async function recordNotification(
  tx: Tx,
  args: {
    orgId: string;
    incidentId: string;
    channel: string;
    kind: string;
    recipient: string;
    payload?: unknown;
    now?: Date;
  },
): Promise<void> {
  await tx.insert(notifications).values({
    id: newId("evt"),
    orgId: args.orgId,
    incidentId: args.incidentId,
    channel: args.channel,
    kind: args.kind,
    recipient: args.recipient,
    payload: args.payload ?? null,
    sentAt: args.now ?? new Date(),
  });
}
