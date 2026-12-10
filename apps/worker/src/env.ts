import { z } from "zod";

/** Worker environment variables (documented in .env.example). */
export const WorkerEnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  /** Seconds between safety sweeps that schedule grouping for any ungrouped detections. */
  GROUP_SWEEP_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  /** Resend API key; without it emails are only logged (local development). */
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().min(3).default("alerts@localhost"),
  DASHBOARD_ORIGIN: z.string().url().default("http://localhost:3000"),
  SENTRY_DSN: z.string().optional(),
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  /** Local demo without accounts: recorded fixes and a local copy of the example app (ADR-0033). */
  DEMO_MODE: z.enum(["true", "false"]).default("false"),
  DEMO_REPO_DIR: z.string().default("/demo-repo"),
  /** Plan limits on (true) or self-hosted / unlimited (false, default; ADR-0033). */
  BILLING_ENABLED: z.enum(["true", "false"]).default("false"),
  /** Self-attack probe key secret (docs/08); must equal the API's. Unset → self-attack off. */
  PROBE_KEY_SECRET: z.string().min(32).optional(),
  /** Slack app bot-token key (same as the API's SLACK_TOKEN_KEY); with SLACK_CLIENT_ID/SECRET. */
  SLACK_TOKEN_KEY: z.string().optional(),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  /** Development only: allow self-attack targets on loopback/private addresses. */
  SELF_ATTACK_ALLOW_INTERNAL_TARGETS: z.enum(["true", "false"]).default("false"),
  /**
   * Where verification runs (ADR-0032): "agent" = verifier session on Managed Agents,
   * "docker" = the same verify.sh in a local locked-down container (needs Docker).
   */
  VERIFY_RUNNER: z.enum(["agent", "docker"]).default("agent"),
  VERIFY_IMAGE: z.string().default("node:24-bookworm"),
  /** Wall-clock cap per agent session, minutes. */
  FIX_SESSION_TIMEOUT_MIN: z.coerce.number().int().min(5).max(180).default(60),
  NODE_ENV: z.string().default("development"),
});
export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;

export function loadWorkerEnv(env: NodeJS.ProcessEnv): WorkerEnv {
  const r = WorkerEnvSchema.safeParse(env);
  if (!r.success)
    throw new Error(
      `invalid worker environment: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    );
  return r.data;
}
