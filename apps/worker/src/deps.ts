import type { Db } from "@patchborn/db";
import type { GitHubApp } from "@patchborn/github";
import type { JobQueue } from "@patchborn/jobs";
import type { SlackApi } from "@patchborn/slack";
import type { FixDeps } from "./fix/context.js";
import type { EmailSender } from "./notify/email.js";
import type { SlackSender } from "./notify/slack.js";
import type { SelfAttackOptions } from "./selfattack/runner.js";

/** Collaborators of every job handler (fakes in tests). */
export interface WorkerDeps {
  db: Db;
  jobs: JobQueue;
  now: () => Date;
  email: EmailSender;
  /** Plan limits on (BILLING_ENABLED=true); off/absent = self-hosted, unlimited (ADR-0033). */
  billingEnabled?: boolean;
  /** Self-attack runner settings (docs/08); absent → self-attack jobs are skipped. */
  selfAttack?: SelfAttackOptions;
  /** Slack app (M6.6): posts messages with buttons; preferred over the webhook. */
  slackApp?: { api: SlackApi; tokenKey: string };
  /** Slack webhook sender (Team plan); absent → Slack is skipped. */
  slack?: SlackSender;
  /** Public dashboard origin, for links in notifications. */
  dashboardOrigin: string;
  /** Fix pipeline collaborators; absent when agents or the GitHub App are not configured. */
  fix?: FixDeps;
  /** GitHub App when configured (onboarding PRs work without the fix agent). */
  github?: GitHubApp;
  log: {
    info(msg: string, data?: Record<string, unknown>): void;
    warn(msg: string, data?: Record<string, unknown>): void;
  };
}

export const consoleLog: WorkerDeps["log"] = {
  info: (msg, data) => console.log(JSON.stringify({ level: "info", msg, ...data })),
  warn: (msg, data) => console.warn(JSON.stringify({ level: "warn", msg, ...data })),
};
