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
