import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.js";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
/** A transaction handle; every repository function takes one. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Creates a Drizzle client over a pg pool. */
export function createDb(connectionString: string, max = 10): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString, max });
  return { db: drizzle(pool, { schema, casing: "snake_case" }), pool };
}

/** Who a tenant transaction acts for. */
export interface OrgScope {
  orgId: string;
  userId?: string | null;
}

/**
 * Runs `fn` in a transaction as the RLS-restricted role with `app.org_id` set (docs/06
 * §Row-level security). Every tenant query goes through here.
 */
export function withOrg<T>(db: Db, scope: OrgScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE app_rls`);
    await tx.execute(
      sql`SELECT set_config('app.org_id', ${scope.orgId}, true), set_config('app.user_id', ${scope.userId ?? ""}, true)`,
    );
    return fn(tx);
  });
}

/** Runs `fn` as the RLS-restricted role for a signed-in user without an org (org picker). */
export function withUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE app_rls`);
    await tx.execute(
      sql`SELECT set_config('app.org_id', '', true), set_config('app.user_id', ${userId}, true)`,
    );
    return fn(tx);
  });
}

/** Runs `fn` as the RLS role with no org or user (only security-definer lookups work). */
export function withAnonymous<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE app_rls`);
    await tx.execute(
      sql`SELECT set_config('app.org_id', '', true), set_config('app.user_id', '', true)`,
    );
    return fn(tx);
  });
}

/**
 * Runs `fn` as the owner role, bypassing RLS. Only for operations that are cross-tenant by
 * nature: auth, webhooks, scheduling, partition maintenance, the global kill switch.
 * Callers live in packages/db (`system.ts`) and are reviewed as such (docs/09 T7).
 */
export function withSystem<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}
