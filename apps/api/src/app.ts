import type { Db } from "@patchborn/db";
import type { JobQueue } from "@patchborn/jobs";
import { patchborn } from "@patchborn/node";
import { toNodeHandler } from "better-auth/node";
import Fastify, { type FastifyInstance } from "fastify";
import type { Auth, SessionResolver } from "./auth.js";
import { errorHandler } from "./errors.js";
import { registerGzipJson } from "./plugins/gzip-json.js";
import { SdkAuth } from "./plugins/sdk-auth.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { type BillingOptions, registerBillingRoutes } from "./routes/billing.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { type GitHubOptions, registerGitHubRoutes } from "./routes/github.js";
import { registerReportRoutes } from "./routes/reports.js";
import { registerSdkRoutes } from "./routes/sdk.js";
import { registerSelfAttackRoutes } from "./routes/self-attack.js";
import { registerSlackRoutes, type SlackOptions } from "./routes/slack.js";
import type { ConfigSigner } from "./signing.js";

/** Runtime settings the API needs (validated from env in server.ts). */
export interface ApiEnv {
  ipSaltSecret: string;
  /** Local demo (DEMO_MODE): fixes are recorded, not written by an agent (ADR-0033). */
  demoMode?: boolean;
  /** Plan limits and Stripe (BILLING_ENABLED); off = self-hosted, everything unlocked (ADR-0033). */
  billingEnabled?: boolean;
  /** Derives per-environment self-attack probe keys (docs/08); absent → self-attack off. */
  probeKeySecret?: string;
}

/** Collaborators injected into the API (London-school tests replace them). */
export interface ApiDeps {
  db: Db;
  jobs: JobQueue;
  signer: ConfigSigner;
  env: ApiEnv;
  sdkAuth: SdkAuth;
  now: () => number;
  dashboard: DashboardOptions | null;
  github: GitHubOptions | null;
  billing: BillingOptions | null;
  slack: SlackOptions | null;
}

/** Dashboard API wiring: who is signed in, and the only origin allowed to mutate. */
export interface DashboardOptions {
  sessions: SessionResolver;
  origin: string;
  /** Better Auth instance mounted at /api/auth/* (absent in unit tests). */
  auth?: Auth;
  /** User ids allowed to use platform admin endpoints (global kill switch). */
  platformAdmins?: string[];
}

export interface BuildOptions {
  db: Db;
  jobs: JobQueue;
  signer: ConfigSigner;
  env: ApiEnv;
  now?: () => number;
  logger?: boolean;
  dashboard?: DashboardOptions;
  github?: GitHubOptions;
  billing?: BillingOptions;
  slack?: SlackOptions;
}

/** Builds the Fastify app (no listen). */
export function buildApi(opts: BuildOptions): { app: FastifyInstance; deps: ApiDeps } {
  const now = opts.now ?? Date.now;
  const deps: ApiDeps = {
    db: opts.db,
    jobs: opts.jobs,
    signer: opts.signer,
    env: opts.env,
    sdkAuth: new SdkAuth(opts.db, now),
    now,
    dashboard: opts.dashboard ?? null,
    github: opts.github ?? null,
    billing: opts.billing ?? null,
    slack: opts.slack ?? null,
  };
  const app = Fastify({
    logger: opts.logger ? { redact: ["req.headers.authorization", "req.headers.cookie"] } : false,
    bodyLimit: 1024 * 1024, // 1 MB (docs/06: event batches ≤ 1 MB)
    trustProxy: true,
    genReqId: () => `req_${Math.random().toString(36).slice(2, 12)}`,
  });
  registerGzipJson(app);
  app.setErrorHandler(errorHandler);
  // selfProtected: this API runs the Patchborn SDK with every detector blocking (docs/09)
  app.get("/healthz", async () => {
    const st = patchborn.status();
    return {
      ok: true,
      selfProtected:
        st.installed && st.enabled && Object.values(st.modes).every((m) => m === "block"),
    };
  });
  registerSdkRoutes(app, deps);
  registerDashboardRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerGitHubRoutes(app, deps);
  registerBillingRoutes(app, deps);
  registerReportRoutes(app, deps);
  registerSelfAttackRoutes(app, deps);
  registerSlackRoutes(app, deps);
  const auth = opts.dashboard?.auth;
  if (auth) {
    const handler = toNodeHandler(auth);
    // Better Auth reads the raw request body itself: no Fastify body parsing in this scope
    void app.register(async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser("*", (_req, _payload, done) => done(null, undefined));
      scope.route({
        method: ["GET", "POST"],
        url: "/api/auth/*",
        handler: async (req, reply) => {
          reply.hijack();
          await handler(req.raw, reply.raw);
        },
      });
    });
  }
  return { app, deps };
}
