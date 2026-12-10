/** Worker process entry: `node dist/main.js` (docs/06 §Worker jobs). */

import Anthropic from "@anthropic-ai/sdk";
import { createDb, system, withSystem } from "@patchborn/db";
import { OctokitGitHubApp } from "@patchborn/github";
import { PgBossJobQueue, QUEUES, type QueueName } from "@patchborn/jobs";
import { HttpSlackApi } from "@patchborn/slack";
import { consoleLog, type WorkerDeps } from "./deps.js";
import { loadWorkerEnv } from "./env.js";
import { loadFixAgentConfig } from "./fix/config.js";
import { demoFixDeps } from "./fix/demo.js";
import { DockerVerifier, HybridRunner } from "./fix/docker-verifier.js";
import { ManagedAgentsRunner } from "./fix/managed-agents-runner.js";
import { DbFixQuota } from "./fix/quota.js";
import { HANDLERS, runJob } from "./handlers.js";
import { LogEmailSender, ResendEmailSender } from "./notify/email.js";
import { HttpSlackSender } from "./notify/slack.js";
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
  slack: new HttpSlackSender(),
  billingEnabled: env.BILLING_ENABLED === "true",
  ...(env.SLACK_TOKEN_KEY && env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET
    ? {
        slackApp: {
          api: new HttpSlackApi(env.SLACK_CLIENT_ID, env.SLACK_CLIENT_SECRET),
          tokenKey: env.SLACK_TOKEN_KEY,
        },
      }
    : {}),
};
if (env.PROBE_KEY_SECRET) {
  if (env.SELF_ATTACK_ALLOW_INTERNAL_TARGETS === "true" && process.env.NODE_ENV === "production") {
    throw new Error("SELF_ATTACK_ALLOW_INTERNAL_TARGETS must not be enabled in production");
  }
  deps.selfAttack = {
    probeKeySecret: env.PROBE_KEY_SECRET,
    allowInternalTargets: env.SELF_ATTACK_ALLOW_INTERNAL_TARGETS === "true",
  };
}

// GitHub App (onboarding and fix PRs); the fix pipeline also needs the agents (ant apply)
const github =
  env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY
    ? new OctokitGitHubApp(
        { appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n") },
        { onTokenMint: system.auditTokenMint(db, "system:worker") },
      )
    : undefined;
if (github) deps.github = github;
const fixConfig = loadFixAgentConfig(process.env);
if (fixConfig && github) {
  deps.fix = {
    runner:
      env.VERIFY_RUNNER === "docker"
        ? new HybridRunner(
            new ManagedAgentsRunner(new Anthropic(), fixConfig),
            new DockerVerifier({ image: env.VERIFY_IMAGE }),
          )
        : new ManagedAgentsRunner(new Anthropic(), fixConfig),
    github,
    config: fixConfig,
    quota: new DbFixQuota(db, () => new Date(), env.BILLING_ENABLED === "true"),
    sessionTimeoutMs: env.FIX_SESSION_TIMEOUT_MIN * 60_000,
  };
}

// demo mode: the whole fix pipeline with recorded fixes, no Anthropic or GitHub (ADR-0033)
if (env.DEMO_MODE === "true") {
  deps.fix = demoFixDeps(env.DEMO_REPO_DIR, "demo/vulnerable-express");
  deps.log.warn("DEMO MODE: fixes are recorded, not written by an AI agent", {});
}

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
await queue.boss.schedule(QUEUES.selfAttack, "0 5 * * 1"); // weekly sweep (docs/08)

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
