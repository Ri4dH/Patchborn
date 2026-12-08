import { newId } from "@patchborn/shared";
import {
  DomainEventPayloads,
  type DomainEventType,
  STREAM_OF_EVENT,
  type StreamType,
} from "@patchborn/shared/schemas";
import { and, asc, eq, max } from "drizzle-orm";
import type { z } from "zod";
import type { Tx } from "./client.js";
import { isUniqueViolation, VersionConflictError } from "./errors.js";
import { project } from "./projections/index.js";
import { domainEvents } from "./schema/index.js";

export type EventPayload<T extends DomainEventType> = z.infer<(typeof DomainEventPayloads)[T]>;

/** An event to append; the payload is validated against docs/10 before it is stored. */
export type NewDomainEvent = {
  [T in DomainEventType]: { type: T; payload: EventPayload<T> };
}[DomainEventType];

/** A stored event as read back from `domain_events`. */
export interface StoredEvent {
  id: string;
  orgId: string;
  streamType: StreamType;
  streamId: string;
  version: number;
  type: DomainEventType;
  payload: unknown;
  actor: string;
  createdAt: Date;
}

export interface AppendArgs {
  orgId: string;
  streamType: StreamType;
  streamId: string;
  /** Version the stream is expected to be at (0 for a new stream). */
  expectedVersion: number;
  actor: string;
  events: NewDomainEvent[];
  now?: Date;
}

/** Current version of a stream (0 when it has no events). */
export async function streamVersion(
  tx: Tx,
  streamType: StreamType,
  streamId: string,
): Promise<number> {
  const rows = await tx
    .select({ v: max(domainEvents.version) })
    .from(domainEvents)
    .where(and(eq(domainEvents.streamType, streamType), eq(domainEvents.streamId, streamId)));
  return rows[0]?.v ?? 0;
}

/**
 * Appends events with optimistic concurrency and applies the synchronous projections in the
 * same transaction (docs/06 §Event store). Throws {@link VersionConflictError} when the
 * stream is not at `expectedVersion`.
 */
export async function appendEvents(tx: Tx, args: AppendArgs): Promise<StoredEvent[]> {
  const createdAt = args.now ?? new Date();
  const stored: StoredEvent[] = args.events.map((e, i) => {
    if (STREAM_OF_EVENT[e.type] !== args.streamType) {
      throw new TypeError(`${e.type} does not belong to stream ${args.streamType}`);
    }
    const payload = DomainEventPayloads[e.type].parse(e.payload);
    return {
      id: newId("evt"),
      orgId: args.orgId,
      streamType: args.streamType,
      streamId: args.streamId,
      version: args.expectedVersion + i + 1,
      type: e.type,
      payload,
      actor: args.actor,
      createdAt,
    };
  });
  if (stored.length === 0) return [];
  const current = await streamVersion(tx, args.streamType, args.streamId);
  if (current !== args.expectedVersion) {
    throw new VersionConflictError(args.streamType, args.streamId, args.expectedVersion);
  }
  try {
    await tx.insert(domainEvents).values(stored);
  } catch (err) {
    if (isUniqueViolation(err, "domain_events_stream_version")) {
      throw new VersionConflictError(args.streamType, args.streamId, args.expectedVersion);
    }
    throw err;
  }
  for (const e of stored) await project(tx, e);
  return stored;
}

/** All events of one stream, in version order. */
export async function readStream(
  tx: Tx,
  streamType: StreamType,
  streamId: string,
): Promise<StoredEvent[]> {
  const rows = await tx
    .select()
    .from(domainEvents)
    .where(and(eq(domainEvents.streamType, streamType), eq(domainEvents.streamId, streamId)))
    .orderBy(asc(domainEvents.version));
  return rows as StoredEvent[];
}
