import type { AddressInfo } from "node:net";
import { buildApi, generateSigningKey, LocalKeySigner } from "@patchborn/api";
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
import { InMemoryJobQueue } from "@patchborn/jobs";
import { newId } from "@patchborn/shared";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";

/** Self-attack probe key secret shared by the e2e API and worker (docs/08). */
export const E2E_PROBE_KEY_SECRET = "e2e-probe-key-secret-e2e-probe-key-00";

export interface Cloud {
  url: string;
  db: Db;
  jobs: InMemoryJobQueue;
  /** "kid:base64" for the SDK's config-public-key env var. */
  publicKey: string;
  tenant: { orgId: string; userId: string; appId: string; environmentId: string; token: string };
  /** For starting a second API process against the same database. */
  dbUrl: string;
  signingKeyPem: string;
  stop(): Promise<void>;
}

/** Postgres + migrations + the real API (in-process) + one tenant with an SDK token. */
export async function startCloud(
  opts: { github?: Parameters<typeof buildApi>[0]["github"] } = {},
): Promise<Cloud> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    "postgres:16-alpine",
  ).start();
  const dbUrl = container.getConnectionUri();
  await runMigrations(dbUrl);
  const { db, pool } = createDb(dbUrl);
  const key = generateSigningKey();
  const jobs = new InMemoryJobQueue();
  const { app } = buildApi({
    db,
    jobs,
    signer: LocalKeySigner.fromPem("k1", key.privatePem),
    env: {
      ipSaltSecret: "e2e-salt-secret-e2e-salt-secret-00",
      probeKeySecret: E2E_PROBE_KEY_SECRET,
    },
    ...(opts.github
      ? {
          github: opts.github,
          dashboard: { sessions: { resolve: async () => null }, origin: "http://127.0.0.1" },
        }
      : {}),
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const port = (app.server.address() as AddressInfo).port;

  const userId = newId("usr");
  await withSystem(db, (tx) =>
    tx.insert(schema.users).values({ id: userId, email: "dev@example.test", name: "Dev" }),
  );
  const orgId = newId("org");
  const tenant = await withOrg(db, { orgId, userId }, async (tx) => {
    await createOrg(tx, { orgId, name: "E2E", userId });
    const { app: a, environments } = await createApp(tx, { orgId, name: "vulnerable-express" });
    const environmentId = (environments[0] as { id: string }).id;
    const { token } = await createSdkToken(tx, { orgId, environmentId, kind: "test" });
    return { orgId, userId, appId: a.id, environmentId, token };
  });
  return {
    url: `http://127.0.0.1:${port}`,
    db,
    jobs,
    publicKey: `k1:${key.publicKeyBase64}`,
    tenant,
    dbUrl,
    signingKeyPem: key.privatePem,
    async stop() {
      await app.close();
      await pool.end();
      await container.stop();
    },
  };
}

/** Polls `fn` until it returns a truthy value or `timeoutMs` passes. */
export async function eventually<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  stepMs = 250,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
