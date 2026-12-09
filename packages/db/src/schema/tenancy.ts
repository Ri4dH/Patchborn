import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const now = () => timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow();

/** Organizations (tenants). */
export const orgs = pgTable("orgs", {
  id: text().primaryKey(),
  name: text().notNull(),
  plan: text().notNull().default("free"),
  stripeCustomerId: text(),
  /** Billing (docs/06 §Webhooks /webhooks/stripe); written only from verified Stripe events. */
  stripeSubscriptionId: text(),
  /** active | past_due | canceled; protection never depends on it (docs/02). */
  billingStatus: text().notNull().default("active"),
  currentPeriodStart: timestamp({ withTimezone: true, mode: "date" }),
  currentPeriodEnd: timestamp({ withTimezone: true, mode: "date" }),
  createdAt: now(),
});

/** Users (also the Better Auth user table). Not tenant-scoped; no RLS. */
export const users = pgTable("users", {
  id: text().primaryKey(),
  githubId: bigint({ mode: "number" }).unique(),
  email: text().notNull().unique(),
  name: text().notNull(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: now(),
  updatedAt: now(),
});

export const memberships = pgTable(
  "memberships",
  {
    orgId: text()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text().notNull(), // owner | admin | member
    createdAt: now(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index().on(t.userId)],
);

export const apps = pgTable(
  "apps",
  {
    id: text().primaryKey(),
    orgId: text()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    name: text().notNull(),
    framework: text(),
    repoFullName: text(),
    githubInstallationId: bigint({ mode: "number" }),
    defaultBranch: text(),
    /** "Install it for me" PR (M5.1), set once it is opened. */
    onboardingPrUrl: text(),
    settings: jsonb().notNull().default(sql`'{}'::jsonb`),
    createdAt: now(),
  },
  (t) => [index().on(t.orgId)],
);

export const environments = pgTable(
  "environments",
  {
    id: text().primaryKey(),
    appId: text()
      .notNull()
      .references(() => apps.id, { onDelete: "cascade" }),
    orgId: text()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    name: text().notNull(), // production | staging
    baseUrl: text(),
    /**
     * Self-attack opt-in (docs/08): `{ enabled, allowMutatingMethods, acknowledgedBy,
     * acknowledgedAt }`; only for environments named "staging" with a base URL.
     */
    selfAttack: jsonb(),
    /** Monotonic SdkConfig version, bumped on any config-relevant change. */
    configVersion: integer().notNull().default(1),
    createdAt: now(),
  },
  (t) => [uniqueIndex().on(t.appId, t.name), index().on(t.orgId)],
);

export const sdkTokens = pgTable(
  "sdk_tokens",
  {
    id: text().primaryKey(),
    orgId: text()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    environmentId: text()
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    /** First 12 characters, shown in the dashboard. */
    prefix: text().notNull(),
    /** sha256(token) hex. The token itself is never stored. */
    hash: text().notNull().unique(),
    createdAt: now(),
    revokedAt: timestamp({ withTimezone: true, mode: "date" }),
    lastUsedAt: timestamp({ withTimezone: true, mode: "date" }),
  },
  (t) => [index().on(t.orgId)],
);
