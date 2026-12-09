import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const ts = () => timestamp({ withTimezone: true, mode: "date" });

/**
 * Raw SDK detections (high volume, not event-sourced). Partitioned by month on
 * `received_at` in the hand-written migration; the primary key includes the partition key.
 */
export const detections = pgTable(
  "detections",
  {
    id: text().notNull(),
    orgId: text().notNull(),
    environmentId: text().notNull(),
    instanceId: text().notNull(),
    incidentId: text(),
    fingerprint: text().notNull(),
    detector: text().notNull(),
    decision: text().notNull(),
    reason: text().notNull(),
    severity: text().notNull(),
    confidence: text().notNull(),
    virtualPatch: boolean().notNull(),
    sink: text().notNull(),
    route: jsonb().notNull(),
    input: jsonb().notNull(),
    operationSnippet: text().notNull(),
    appFrame: jsonb(),
    appFrames: jsonb().notNull(),
    gitSha: text().notNull(),
    ipHash: text(),
    userIdHash: text(),
    probeRunId: text(),
    occurredAt: ts().notNull(),
    receivedAt: ts().notNull().defaultNow(),
    groupedAt: ts(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.receivedAt] }),
    index().on(t.environmentId, t.fingerprint, t.occurredAt),
    index().on(t.orgId, t.groupedAt),
  ],
);

/** Idempotency for webhook deliveries (GitHub, Stripe). Global, not tenant data. */
export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: text().primaryKey(),
  source: text().notNull(),
  receivedAt: ts().notNull().defaultNow(),
});

/** Sent notifications (debounce: max one per incident per hour, docs/06). */
export const notifications = pgTable(
  "notifications",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    incidentId: text().notNull(),
    channel: text().notNull(), // email | slack
    kind: text().notNull(), // incident_opened | ...
    recipient: text().notNull(),
    payload: jsonb(),
    sentAt: ts().notNull().defaultNow(),
  },
  (t) => [index().on(t.incidentId, t.channel, t.sentAt), index().on(t.orgId)],
);

/** Platform-wide settings (global kill switch). Written only by the admin endpoint. */
export const platformSettings = pgTable(
  "platform_settings",
  {
    key: text().notNull(),
    value: jsonb().notNull(),
    updatedAt: ts().notNull().defaultNow(),
    updatedBy: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.key] })],
);

/** Audit log of platform-admin actions (global kill switch, plan overrides; docs/09). */
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: text().primaryKey(),
    actor: text().notNull(),
    action: text().notNull(),
    payload: jsonb().notNull(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index().on(t.createdAt)],
);

/** Agent sessions already deleted by the retention job (docs/09: code deleted ≤ 7 days). */
export const deletedAgentSessions = pgTable("deleted_agent_sessions", {
  sessionId: text().primaryKey(),
  deletedAt: ts().notNull().defaultNow(),
});

/**
 * Fix outputs of an attempt (docs/09 data inventory: "Fix outputs (patch, logs)", 30 days):
 * the agent's report.json and its patch, shown as a suggestion when an incident needs a
 * human. Kept in Postgres instead of object storage (ADR-0019). Tenant table with RLS.
 */
export const fixOutputs = pgTable(
  "fix_outputs",
  {
    fixAttemptId: text().primaryKey(),
    orgId: text().notNull(),
    incidentId: text().notNull(),
    /** Validated report.json, or null when the agent produced none/invalid. */
    report: jsonb(),
    /** The agent's patch (≤ 512 KB), or null. */
    patch: text(),
    /** Furthest stage the patch reached: produced | validated | verified. */
    patchStage: text(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index().on(t.incidentId), index().on(t.createdAt)],
);

/**
 * Frozen monthly reports (docs/02 F5). Detections expire after 7–90 days, so a finished
 * month is snapshotted by the `reports.monthly` job and served from here. Tenant table, RLS.
 */
export const monthlyReports = pgTable(
  "monthly_reports",
  {
    orgId: text().notNull(),
    appId: text().notNull(),
    month: text().notNull(),
    data: jsonb().notNull(),
    generatedAt: ts().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.month] }), index().on(t.orgId)],
);

/**
 * Self-attack runs (docs/08). Status: verifying → running → completed, or
 * ownership_unverified / failed / skipped. Tenant table with RLS.
 */
export const selfAttackRuns = pgTable(
  "self_attack_runs",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    environmentId: text().notNull(),
    status: text().notNull(),
    trigger: text().notNull(),
    nonce: text().notNull(),
    /** Set by ingest when the target's SDK reports `probe_seen` (ownership proven). */
    verifiedAt: ts(),
    requestsSent: integer().notNull().default(0),
    /** Run report: routes covered, findings by detector, coverage gaps. */
    report: jsonb(),
    error: text(),
    startedAt: ts().notNull().defaultNow(),
    finishedAt: ts(),
  },
  (t) => [index().on(t.environmentId, t.startedAt), index().on(t.orgId)],
);

/** The org's Slack app installation (M6.6). The bot token is stored encrypted. RLS. */
export const slackInstallations = pgTable(
  "slack_installations",
  {
    orgId: text().primaryKey(),
    teamId: text().notNull(),
    teamName: text().notNull(),
    botTokenEnc: text().notNull(),
    channelId: text().notNull(),
    channelName: text().notNull(),
    installedBy: text().notNull(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index().on(t.teamId)],
);

/** Slack user → Patchborn user, so a button click acts with that user's rights. RLS. */
export const slackUserLinks = pgTable(
  "slack_user_links",
  {
    teamId: text().notNull(),
    slackUserId: text().notNull(),
    orgId: text().notNull(),
    userId: text().notNull(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.slackUserId] }), index().on(t.orgId)],
);
