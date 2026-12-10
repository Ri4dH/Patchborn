import {
  activeSelfAttackRun,
  getEnvironment,
  getOrgBilling,
  listSelfAttackRuns,
  selfAttackSettingsOf,
  setSelfAttack,
  withOrg,
} from "@patchborn/db";
import { QUEUES } from "@patchborn/jobs";
import { limitsFor } from "@patchborn/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { dashboardPrincipal, requireAdmin } from "../plugins/session.js";

const Params = z.object({ envId: z.string().min(1).max(64) });
const BaseUrl = z
  .url({ protocol: /^https?$/ })
  .max(500)
  .refine((u) => {
    const url = new URL(u);
    return !url.username && !url.password && !url.hash;
  }, "a base URL without credentials or fragment");
const Patch = z.strictObject({
  enabled: z.boolean(),
  baseUrl: BaseUrl.nullable(),
  allowMutatingMethods: z.boolean().default(false),
  /** Required to enable: the admin acknowledges that Patchborn sends attack traffic. */
  acknowledge: z.boolean().default(false),
});

/** Self-attack opt-in, runs and reports per staging environment (docs/08, M6.2). */
export function registerSelfAttackRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const dashboard = deps.dashboard;
  if (!dashboard) return;
  const auth = (req: FastifyRequest) =>
    dashboardPrincipal(req, deps.db, dashboard.sessions, dashboard.origin);
  const scoped = <T>(p: { orgId: string; userId: string }, fn: Parameters<typeof withOrg<T>>[2]) =>
    withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, fn);

  app.get("/api/environments/:envId/self-attack", async (req) => {
    const p = await auth(req);
    const { envId } = Params.parse(req.params);
    return scoped(p, async (tx) => {
      const env = await getEnvironment(tx, envId);
      return {
        environment: env.name,
        baseUrl: env.baseUrl,
        settings: selfAttackSettingsOf(env),
        runs: await listSelfAttackRuns(tx, envId),
      };
    });
  });

  app.patch("/api/environments/:envId/self-attack", async (req) => {
    const p = await auth(req);
    requireAdmin(p);
    const { envId } = Params.parse(req.params);
    const body = Patch.parse(req.body);
    const now = new Date(deps.now());
    return scoped(p, async (tx) => {
      const env = await getEnvironment(tx, envId);
      const current = selfAttackSettingsOf(env);
      if (body.enabled) {
        if (env.name !== "staging")
          throw new ApiError(
            "state_conflict",
            "Self-attack runs only against an environment named staging, never production.",
          );
        if (!body.baseUrl)
          throw new ApiError("validation_failed", "A staging base URL is required.");
        if (
          !limitsFor((await getOrgBilling(tx, p.orgId, now)).plan, deps.env.billingEnabled === true)
            .selfAttack
        ) {
          throw new ApiError("plan_limit", "Self-attack is part of the Pro and Team plans.");
        }
        if (!current?.enabled && !body.acknowledge) {
          throw new ApiError(
            "validation_failed",
            "Enabling self-attack sends attack traffic to your staging environment; acknowledge it to continue.",
          );
        }
      }
      const settings = body.enabled
        ? {
            enabled: true,
            allowMutatingMethods: body.allowMutatingMethods,
            acknowledgedBy: current?.enabled ? current.acknowledgedBy : p.userId,
            acknowledgedAt: current?.enabled ? current.acknowledgedAt : now.toISOString(),
          }
        : current
          ? { ...current, enabled: false }
          : null;
      await setSelfAttack(tx, envId, settings, body.baseUrl);
      return { baseUrl: body.baseUrl, settings };
    });
  });

  app.post("/api/environments/:envId/self-attack/runs", async (req, reply) => {
    const p = await auth(req);
    requireAdmin(p);
    const { envId } = Params.parse(req.params);
    await scoped(p, async (tx) => {
      const env = await getEnvironment(tx, envId);
      if (!selfAttackSettingsOf(env)?.enabled)
        throw new ApiError("state_conflict", "Self-attack is not enabled for this environment.");
      if (await activeSelfAttackRun(tx, envId))
        throw new ApiError("state_conflict", "A self-attack run is already in progress.");
    });
    await deps.jobs.send(
      QUEUES.selfAttack,
      { orgId: p.orgId, environmentId: envId, trigger: "manual" },
      { singletonKey: `selfattack:${envId}:manual` },
    );
    return reply.status(202).send({ queued: true });
  });
}
