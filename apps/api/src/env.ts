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
  /** Public origin of the dashboard, which proxies /api/* here (ADR-0012). */
  DASHBOARD_ORIGIN: z.string().url().default("http://localhost:3000"),
  BETTER_AUTH_SECRET: z.string().min(32),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  /** Email + password sign-in for local development only; refused in production. */
  AUTH_ALLOW_PASSWORD: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  NODE_ENV: z.string().default("development"),
  /** Comma-separated user ids allowed to use the global kill switch. */
  PLATFORM_ADMIN_USER_IDS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  /** GitHub App (docs/07): id, PEM private key, slug, webhook secret; all-or-nothing. */
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  GITHUB_APP_SLUG: z.string().optional(),
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
  /** Signs the GitHub install round-trip state (≥ 32 chars). */
  GITHUB_STATE_SECRET: z.string().min(32).optional(),
  /**
   * Local demo without accounts (docker compose, ADR-0033): generated secrets, a demo user,
   * recorded fixes. Never expose a demo instance.
   */
  DEMO_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Where the demo writes the SDK token and config public key for the example app. */
  DEMO_DIR: z.string().default("/demo"),
  /** Plan limits + Stripe. Off (default) = self-hosted, everything unlocked (ADR-0033). */
  BILLING_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Stripe Billing (docs/06); all four or none, used only with BILLING_ENABLED=true. */
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_PRO: z.string().optional(),
  STRIPE_PRICE_TEAM: z.string().optional(),
  /** Derives self-attack probe keys (docs/08); same value in API and worker. Unset → off. */
  PROBE_KEY_SECRET: z.string().min(32).optional(),
  /** Slack app (M6.6); all or none. Token key: 32 bytes base64 (openssl rand -base64 32). */
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_SIGNING_SECRET: z.string().optional(),
  SLACK_TOKEN_KEY: z.string().optional(),
  SLACK_STATE_SECRET: z.string().min(32).optional(),
  /** Public base URL of this API (Slack OAuth redirect, webhooks), e.g. https://api.<domain>. */
  API_PUBLIC_URL: z.string().url().optional(),
  /** Sentry DSN; errors only, with request data scrubbed. Empty → Sentry off. */
  SENTRY_DSN: z.string().optional(),
});
export type ApiEnvVars = z.infer<typeof ApiEnvSchema>;

/** Parses env; throws a readable error listing missing / invalid variables. */
export function loadApiEnv(env: NodeJS.ProcessEnv): ApiEnvVars {
  const r = ApiEnvSchema.safeParse(env);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid API environment:\n${lines.join("\n")}`);
  }
  if (r.data.NODE_ENV === "production" && r.data.AUTH_ALLOW_PASSWORD && !r.data.DEMO_MODE) {
    throw new Error("AUTH_ALLOW_PASSWORD must not be enabled in production");
  }
  return r.data;
}
