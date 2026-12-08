import { z } from "zod";

/** Worker environment variables (documented in .env.example). */
export const WorkerEnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  /** Seconds between safety sweeps that schedule grouping for any ungrouped detections. */
  GROUP_SWEEP_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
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
