import type { Db } from "@patchborn/db";
import type { JobQueue } from "@patchborn/jobs";
import Fastify, { type FastifyInstance } from "fastify";
import { errorHandler } from "./errors.js";
import { registerGzipJson } from "./plugins/gzip-json.js";
import { SdkAuth } from "./plugins/sdk-auth.js";
import { registerSdkRoutes } from "./routes/sdk.js";
import type { ConfigSigner } from "./signing.js";

/** Runtime settings the API needs (validated from env in server.ts). */
export interface ApiEnv {
  ipSaltSecret: string;
}

/** Collaborators injected into the API (London-school tests replace them). */
export interface ApiDeps {
  db: Db;
  jobs: JobQueue;
  signer: ConfigSigner;
  env: ApiEnv;
  sdkAuth: SdkAuth;
  now: () => number;
}

export interface BuildOptions {
  db: Db;
  jobs: JobQueue;
  signer: ConfigSigner;
  env: ApiEnv;
  now?: () => number;
  logger?: boolean;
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
  };
  const app = Fastify({
    logger: opts.logger ? { redact: ["req.headers.authorization", "req.headers.cookie"] } : false,
    bodyLimit: 1024 * 1024, // 1 MB (docs/06: event batches ≤ 1 MB)
    trustProxy: true,
    genReqId: () => `req_${Math.random().toString(36).slice(2, 12)}`,
  });
  registerGzipJson(app);
  app.setErrorHandler(errorHandler);
  app.get("/healthz", async () => ({ ok: true }));
  registerSdkRoutes(app, deps);
  return { app, deps };
}
