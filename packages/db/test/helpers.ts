import { newId } from "@patchborn/shared";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, type Db, withOrg, withSystem } from "../src/client.js";
import { runMigrations } from "../src/migrate.js";
import { createApp, createOrg } from "../src/repositories/tenancy.js";
import { users } from "../src/schema/index.js";

export interface TestDb {
  db: Db;
  url: string;
  stop(): Promise<void>;
}

/** Throwaway Postgres 16 with migrations applied. */
export async function startTestDb(): Promise<TestDb> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    "postgres:16-alpine",
  ).start();
  const url = container.getConnectionUri();
  await runMigrations(url);
  const { db, pool } = createDb(url);
  return {
    db,
    url,
    async stop() {
      await pool.end();
      await container.stop();
    },
  };
}

export interface Tenant {
  orgId: string;
  userId: string;
  appId: string;
  environmentId: string;
}

/** Creates a user, an org owned by that user, and one app with a production environment. */
export async function seedTenant(db: Db, name: string): Promise<Tenant> {
  const userId = newId("usr");
  await withSystem(db, (tx) =>
    tx.insert(users).values({ id: userId, email: `${userId}@example.test`, name }),
  );
  const orgId = newId("org");
  return withOrg(db, { orgId, userId }, async (tx) => {
    await createOrg(tx, { orgId, name, userId });
    const { app, environments } = await createApp(tx, { orgId, name: `${name}-app` });
    return { orgId, userId, appId: app.id, environmentId: (environments[0] as { id: string }).id };
  });
}
