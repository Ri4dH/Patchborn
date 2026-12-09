import type { GitHubApp } from "@patchborn/github";
import type { FixAgentConfig } from "./config.js";
import type { FixRunner } from "./runner.js";

/** Plan checks for fix PRs (docs/06 §Plan enforcement). */
export interface FixQuota {
  /** Null when allowed, otherwise the reason ("quota_exceeded" message for the UI). */
  check(orgId: string, appId: string): Promise<string | null>;
}

/** No limits (eval harness, tests). */
export const unlimitedQuota: FixQuota = { check: async () => null };

/** Collaborators of the fix pipeline. */
export interface FixDeps {
  runner: FixRunner;
  github: GitHubApp;
  config: FixAgentConfig;
  quota: FixQuota;
  /** Hard wall-clock cap per agent session. */
  sessionTimeoutMs: number;
}

/** Automatic attempts before needs_human (docs/07 §Retries). */
export const MAX_AUTO_ATTEMPTS = 2;
/** Total attempts including manual retries from the dashboard. */
export const MAX_TOTAL_ATTEMPTS = 4;
