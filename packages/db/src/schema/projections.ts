import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = () => timestamp({ withTimezone: true, mode: "date" });

/** Incident projection (docs/06). One open incident per (environment, fingerprint). */
export const incidents = pgTable(
  "incidents",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    appId: text().notNull(),
    environmentId: text().notNull(),
    fingerprint: text().notNull(),
    detector: text().notNull(),
    severity: text().notNull(),
    status: text().notNull(),
    origin: text().notNull().default("production"),
    route: text(),
    sink: text().notNull(),
    appFrame: jsonb(),
    firstSeen: ts().notNull(),
    lastSeen: ts().notNull(),
    detectionCount: integer().notNull().default(0),
    blockedCount: integer().notNull().default(0),
    currentFixAttemptId: text(),
    fixAttempts: integer().notNull().default(0),
    prUrl: text(),
    prNumber: integer(),
    mergeCommitSha: text(),
    autoFixPaused: boolean().notNull().default(false),
    needsHumanReason: text(),
    ignoredReason: text(),
    /** Stream version of the last applied event. */
    version: integer().notNull(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("incidents_open_fingerprint")
      .on(t.environmentId, t.fingerprint)
      .where(sql`status NOT IN ('resolved', 'ignored')`),
    index().on(t.orgId, t.status),
    index().on(t.appId),
  ],
);

export const fixAttempts = pgTable(
  "fix_attempts",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    incidentId: text().notNull(),
    attemptNo: integer().notNull(),
    status: text().notNull(), // running | pr_opened | failed
    sessionId: text(),
    agentVersion: text(),
    costUsd: numeric({ precision: 10, scale: 4 }),
    patchSha256: text(),
    prNumber: integer(),
    failureReason: text(),
    failureDetail: text(),
    startedAt: ts().notNull(),
    finishedAt: ts(),
    version: integer().notNull(),
  },
  (t) => [index().on(t.incidentId), index().on(t.orgId)],
);

export const virtualPatches = pgTable(
  "virtual_patches",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    environmentId: text().notNull(),
    fingerprint: text().notNull(),
    status: text().notNull(), // active | lifted
    reason: text().notNull(),
    createdAt: ts().notNull(),
    liftedAt: ts(),
    version: integer().notNull(),
  },
  (t) => [index().on(t.environmentId, t.status), index().on(t.orgId)],
);

export const instances = pgTable(
  "instances",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    environmentId: text().notNull(),
    hostnameHash: text().notNull(),
    nodeVersion: text().notNull(),
    sdkVersion: text().notNull(),
    gitSha: text().notNull(),
    mode: jsonb().notNull(),
    frameworks: jsonb().notNull().default(sql`'[]'::jsonb`),
    libraries: jsonb().notNull().default(sql`'[]'::jsonb`),
    configVersion: integer(),
    counters: jsonb().notNull(),
    uptimeSec: bigint({ mode: "number" }).notNull().default(0),
    firstSeenAt: ts().notNull().defaultNow(),
    lastHeartbeatAt: ts().notNull(),
  },
  (t) => [index().on(t.environmentId, t.lastHeartbeatAt), index().on(t.orgId)],
);

export const routes = pgTable(
  "routes",
  {
    orgId: text().notNull(),
    environmentId: text().notNull(),
    method: text().notNull(),
    template: text().notNull(),
    paramNames: text().array().notNull(),
    lastSeen: ts().notNull(),
    hitCount: bigint({ mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.environmentId, t.method, t.template] }), index().on(t.orgId)],
);
