import {
  createApp,
  createDb,
  createOrg,
  createSdkToken,
  type Db,
  runMigrations,
  schema,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { newId } from "@patchborn/shared";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";

export interface TestDb {
  db: Db;
  url: string;
  stop(): Promise<void>;
}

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
    stop: async () => {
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
  token: string;
  tokenId: string;
}

export async function seedTenant(db: Db, name: string): Promise<Tenant> {
  const userId = newId("usr");
  await withSystem(db, (tx) =>
    tx.insert(schema.users).values({ id: userId, email: `${userId}@example.test`, name }),
  );
  const orgId = newId("org");
  return withOrg(db, { orgId, userId }, async (tx) => {
    await createOrg(tx, { orgId, name, userId });
    const { app, environments } = await createApp(tx, { orgId, name: `${name}-app` });
    const environmentId = (environments[0] as { id: string }).id;
    const tok = await createSdkToken(tx, { orgId, environmentId, kind: "live" });
    return { orgId, userId, appId: app.id, environmentId, token: tok.token, tokenId: tok.id };
  });
}
