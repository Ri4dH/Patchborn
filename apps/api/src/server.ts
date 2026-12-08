/** API process entry: `node dist/server.js`. */
import { createDb } from "@patchborn/db";
import { PgBossJobQueue } from "@patchborn/jobs";
import { buildApi } from "./app.js";
import { loadApiEnv } from "./env.js";
import { LocalKeySigner } from "./signing.js";

const env = loadApiEnv(process.env);
const { db, pool } = createDb(env.DATABASE_URL);
const jobs = await PgBossJobQueue.start(env.DATABASE_URL);
const { app } = buildApi({
  db,
  jobs,
  signer: LocalKeySigner.fromPem(env.CONFIG_SIGNING_KID, env.CONFIG_SIGNING_KEY),
  env: { ipSaltSecret: env.IP_SALT_SECRET },
  logger: true,
});

await app.listen({ host: env.HOST, port: env.PORT });

async function shutdown(): Promise<void> {
  await app.close();
  await jobs.stop();
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
