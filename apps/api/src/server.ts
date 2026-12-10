/** API process entry: `node dist/server.js`. */
import { StripeBillingProvider } from "@patchborn/billing";
import { createDb, system } from "@patchborn/db";
import { OctokitGitHubApp } from "@patchborn/github";
import { PgBossJobQueue } from "@patchborn/jobs";
import { HttpSlackApi } from "@patchborn/slack";
import { buildApi } from "./app.js";
import { BetterAuthSessions, createAuth } from "./auth.js";
import { bootstrapDemo, demoEnvDefaults } from "./demo.js";
import { loadApiEnv } from "./env.js";
import { initSentry } from "./sentry.js";
import { LocalKeySigner } from "./signing.js";

const demoKey = demoEnvDefaults(process.env);
const env = loadApiEnv(process.env);
const { db, pool } = createDb(env.DATABASE_URL);
const jobs = await PgBossJobQueue.start(env.DATABASE_URL);
const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.DASHBOARD_ORIGIN,
  github:
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }
      : null,
  allowPassword: env.AUTH_ALLOW_PASSWORD,
});
const github =
  env.GITHUB_APP_ID &&
  env.GITHUB_APP_PRIVATE_KEY &&
  env.GITHUB_APP_SLUG &&
  env.GITHUB_WEBHOOK_SECRET &&
  env.GITHUB_STATE_SECRET
    ? {
        app: new OctokitGitHubApp(
          {
            appId: env.GITHUB_APP_ID,
            privateKey: env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n"),
          },
          { onTokenMint: system.auditTokenMint(db, "system:api") },
        ),
        slug: env.GITHUB_APP_SLUG,
        webhookSecret: env.GITHUB_WEBHOOK_SECRET,
        stateSecret: env.GITHUB_STATE_SECRET,
      }
    : undefined;
const billing =
  env.BILLING_ENABLED &&
  env.STRIPE_SECRET_KEY &&
  env.STRIPE_WEBHOOK_SECRET &&
  env.STRIPE_PRICE_PRO &&
  env.STRIPE_PRICE_TEAM
    ? {
        provider: new StripeBillingProvider(env.STRIPE_SECRET_KEY, {
          pro: env.STRIPE_PRICE_PRO,
          team: env.STRIPE_PRICE_TEAM,
        }),
        prices: { pro: env.STRIPE_PRICE_PRO, team: env.STRIPE_PRICE_TEAM },
        webhookSecret: env.STRIPE_WEBHOOK_SECRET,
      }
    : undefined;
const slack =
  env.SLACK_CLIENT_ID &&
  env.SLACK_CLIENT_SECRET &&
  env.SLACK_SIGNING_SECRET &&
  env.SLACK_TOKEN_KEY &&
  env.SLACK_STATE_SECRET &&
  env.API_PUBLIC_URL
    ? {
        api: new HttpSlackApi(env.SLACK_CLIENT_ID, env.SLACK_CLIENT_SECRET),
        clientId: env.SLACK_CLIENT_ID,
        signingSecret: env.SLACK_SIGNING_SECRET,
        tokenKey: env.SLACK_TOKEN_KEY,
        stateSecret: env.SLACK_STATE_SECRET,
        redirectUri: `${env.API_PUBLIC_URL}/slack/oauth/callback`,
      }
    : undefined;
const signer = LocalKeySigner.fromPem(env.CONFIG_SIGNING_KID, env.CONFIG_SIGNING_KEY);
const { app } = buildApi({
  db,
  jobs,
  signer,
  env: {
    ipSaltSecret: env.IP_SALT_SECRET,
    billingEnabled: env.BILLING_ENABLED,
    demoMode: env.DEMO_MODE,
    ...(env.PROBE_KEY_SECRET ? { probeKeySecret: env.PROBE_KEY_SECRET } : {}),
  },
  logger: true,
  dashboard: {
    sessions: new BetterAuthSessions(auth),
    origin: env.DASHBOARD_ORIGIN,
    auth,
    platformAdmins: env.PLATFORM_ADMIN_USER_IDS,
  },
  ...(github ? { github } : {}),
  ...(billing ? { billing } : {}),
  ...(slack ? { slack } : {}),
});

const report = initSentry(env.SENTRY_DSN, "api", env.NODE_ENV);
if (report) {
  app.addHook("onError", async (_req, reply, err) => {
    if (reply.statusCode >= 500 || !reply.statusCode) report(err);
  });
}

if (env.DEMO_MODE) {
  await bootstrapDemo(db, auth, env.DEMO_DIR, {
    kid: env.CONFIG_SIGNING_KID,
    base64: demoKey.publicKeyBase64 ?? signer.publicKeyBase64(),
  });
  app.log.warn(
    "DEMO MODE: public demo login, generated secrets, recorded fixes. Never expose this instance.",
  );
}
await app.listen({ host: env.HOST, port: env.PORT });

async function shutdown(): Promise<void> {
  await app.close();
  await jobs.stop();
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
