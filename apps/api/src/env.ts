import { z } from "zod";

/** API environment variables (documented in .env.example). Validated at startup. */
export const ApiEnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Ed25519 private key, PKCS#8 PEM or base64 DER (KMS / sealed secret in production). */
  CONFIG_SIGNING_KEY: z.string().min(40),
  CONFIG_SIGNING_KID: z.string().min(1).max(64).default("k1"),
  /** Secret for deriving per-org IP hash salts. */
  IP_SALT_SECRET: z.string().min(32),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug"]).default("info"),
});
export type ApiEnvVars = z.infer<typeof ApiEnvSchema>;

/** Parses env; throws a readable error listing missing / invalid variables. */
export function loadApiEnv(env: NodeJS.ProcessEnv): ApiEnvVars {
  const r = ApiEnvSchema.safeParse(env);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid API environment:\n${lines.join("\n")}`);
  }
  return r.data;
}
