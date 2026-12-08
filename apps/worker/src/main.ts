/** Worker process entry: `node dist/main.js` (docs/06 §Worker jobs). */
import { createDb, system, withSystem } from "@patchborn/db";
import { PgBossJobQueue, QUEUES, type QueueName } from "@patchborn/jobs";
import { consoleLog, type WorkerDeps } from "./deps.js";
import { loadWorkerEnv } from "./env.js";
import { HANDLERS, runJob } from "./handlers.js";
import { LogEmailSender, ResendEmailSender } from "./notify/email.js";
import { initSentry } from "./sentry.js";

const env = loadWorkerEnv(process.env);
const { db, pool } = createDb(env.DATABASE_URL);
const queue = await PgBossJobQueue.start(env.DATABASE_URL);
const deps: WorkerDeps = {
  db,
  jobs: queue,
  now: () => new Date(),
  log: consoleLog,
  email: env.RESEND_API_KEY
    ? new ResendEmailSender(env.RESEND_API_KEY, env.EMAIL_FROM)
    : new LogEmailSender(),
  dashboardOrigin: env.DASHBOARD_ORIGIN,
};

const report = initSentry(env.SENTRY_DSN, "worker", env.NODE_ENV);
for (const name of Object.keys(HANDLERS) as QueueName[]) {
  await queue.boss.work(name, async (jobs) => {
    for (const job of jobs) {
      try {
        await runJob(deps, name, job.data);
      } catch (err) {
        report?.(err);
        throw err; // pg-boss retries
      }
    }
  });
}

// cron (docs/06 §Worker jobs)
await queue.boss.schedule(QUEUES.quietCheck, "*/15 * * * *");
await queue.boss.schedule(QUEUES.retention, "0 3 * * *");
await queue.boss.schedule(QUEUES.reportsMonthly, "0 6 1 * *");

// safety net: schedule grouping for environments whose ingest-time job was lost
const sweep = setInterval(() => {
  void withSystem(db, (tx) => system.environmentsWithUngrouped(tx))
    .then((envs) =>
      Promise.all(envs.map((e) => queue.send(QUEUES.group, e, { singletonKey: e.environmentId }))),
    )
    .catch((err: unknown) => consoleLog.warn("sweep failed", { error: String(err) }));
}, env.GROUP_SWEEP_SECONDS * 1000);
sweep.unref();

consoleLog.info("worker started", { queues: Object.keys(HANDLERS) });

async function shutdown(): Promise<void> {
  clearInterval(sweep);
  await queue.stop();
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
