import { index, integer, jsonb, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

/** Event store (docs/06): incident, virtual-patch and fix-attempt state changes. */
export const domainEvents = pgTable(
  "domain_events",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    streamType: text().notNull(),
    streamId: text().notNull(),
    version: integer().notNull(),
    type: text().notNull(),
    payload: jsonb().notNull(),
    actor: text().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("domain_events_stream_version").on(t.streamType, t.streamId, t.version),
    index().on(t.orgId, t.createdAt),
  ],
);
