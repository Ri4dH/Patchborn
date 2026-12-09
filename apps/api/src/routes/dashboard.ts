import {
  appendEvents,
  countApps,
  createApp,
  createSdkToken,
  findVirtualPatch,
  fixSuggestion,
  getApp,
  getAppSettings,
  getIncident,
  getOrg,
  getOrgBilling,
  incidentCounts,
  incidentTimeline,
  listApps,
  listEnvironments,
  listFixAttempts,
  listIncidentDetections,
  listIncidents,
  listInstances,
  listMyMemberships,
  listRoutes,
  listSdkTokens,
  recordAutoFixConsent,
  revokeSdkToken,
  updateAppSettings,
  withOrg,
  withUser,
} from "@patchborn/db";
import { QUEUES } from "@patchborn/jobs";
import { INCIDENT_STATUSES, newId } from "@patchborn/shared";
import { AppSettingsPatch } from "@patchborn/shared/schemas";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { assertCanCreateApp, assertSettingsAllowed } from "../plan-limits.js";

const AUTO_FIX_CONSENT_REQUIRED =
  "Auto-fix sends the code of affected files to the fix agent (Anthropic) for each incident. An admin must accept this in the app's settings first.";

import { type DashboardPrincipal, dashboardPrincipal, requireAdmin } from "../plugins/session.js";

const Id = z.string().min(1).max(64);
const AppParams = z.object({ appId: Id });
const EnvParams = z.object({ appId: Id, envId: Id });
const IncidentParams = z.object({ id: Id });
const CreateApp = z.object({
  name: z.string().trim().min(1).max(80),
  framework: z.enum(["express", "fastify", "next", "http"]).nullable().optional(),
  environments: z
    .array(z.enum(["production", "staging"]))
    .min(1)
    .max(2)
    .default(["production"]),
});
const IncidentQuery = z.object({ status: z.string().optional(), env: Id.optional() });
const IgnoreBody = z.object({ reason: z.string().trim().min(1).max(500) });
const VirtualPatchBody = z.object({ active: z.boolean() });

/** Dashboard API (docs/06 §Dashboard API). Every query runs org-scoped under RLS. */
export function registerDashboardRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const dashboard = deps.dashboard;
  if (!dashboard) return;
  const auth = (req: FastifyRequest): Promise<DashboardPrincipal> =>
    dashboardPrincipal(req, deps.db, dashboard.sessions, dashboard.origin);
  const scoped = <T>(p: DashboardPrincipal, fn: Parameters<typeof withOrg<T>>[2]) =>
    withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, fn);

  app.get("/api/me", async (req) => {
    const p = await auth(req);
    const memberships = await withUser(deps.db, p.userId, (tx) => listMyMemberships(tx, p.userId));
    const orgs = await Promise.all(
      memberships.map(async (m) => ({
        id: m.orgId,
        role: m.role,
        name:
          (
            await withOrg(deps.db, { orgId: m.orgId, userId: p.userId }, (tx) =>
              getOrg(tx, m.orgId),
            )
          )?.name ?? m.orgId,
      })),
    );
    return { user: { id: p.userId, email: p.email }, currentOrgId: p.orgId, orgs };
  });

  app.get("/api/apps", async (req) => {
    const p = await auth(req);
    return scoped(p, async (tx) => ({ apps: await listApps(tx) }));
  });

  app.post("/api/apps", async (req, reply) => {
    const p = await auth(req);
    requireAdmin(p);
    const body = CreateApp.parse(req.body);
    const now = new Date(deps.now());
    const { created, billing, apps } = await scoped(p, async (tx) => {
      await assertCanCreateApp(tx, p.orgId, now);
      const created = await createApp(tx, {
        orgId: p.orgId,
        name: body.name,
        framework: body.framework ?? null,
        environments: body.environments,
      });
      return {
        created,
        billing: await getOrgBilling(tx, p.orgId, now),
        apps: await countApps(tx, p.orgId),
      };
    });
    // Pro bills per app (docs/02): keep the subscription quantity equal to the app count
    if (deps.billing && billing.plan === "pro" && billing.stripeSubscriptionId) {
      await deps.billing.provider
        .setQuantity(billing.stripeSubscriptionId, apps)
        .catch((err: unknown) => {
          req.log.error({ err }, "could not update the Pro subscription quantity");
        });
    }
    return reply.status(201).send(created);
  });

  app.get("/api/apps/:appId", async (req) => {
    const p = await auth(req);
    const { appId } = AppParams.parse(req.params);
    return scoped(p, async (tx) => {
      const a = await getApp(tx, appId);
      return {
        app: a,
        settings: await getAppSettings(tx, appId),
        environments: await listEnvironments(tx, appId),
        incidentCounts: await incidentCounts(tx, appId),
      };
    });
  });

  app.patch("/api/apps/:appId", async (req) => {
    const p = await auth(req);
    requireAdmin(p);
    const { appId } = AppParams.parse(req.params);
    const body = (req.body ?? {}) as { settings?: unknown; autoFixConsent?: unknown };
    const patch = AppSettingsPatch.parse(body.settings ?? {});
    const now = new Date(deps.now());
    return scoped(p, async (tx) => {
      await assertSettingsAllowed(tx, p.orgId, patch, now);
      // docs/07: code is processed by the fix agent only after explicit consent
      if (patch.autoFix === true && !(await getAppSettings(tx, appId)).autoFixConsent) {
        if (body.autoFixConsent !== true) {
          throw new ApiError("validation_failed", AUTO_FIX_CONSENT_REQUIRED);
        }
        await recordAutoFixConsent(tx, appId, p.userId, now);
      }
      return { settings: await updateAppSettings(tx, appId, patch) };
    });
  });

  app.post("/api/apps/:appId/environments/:envId/tokens", async (req, reply) => {
    const p = await auth(req);
    requireAdmin(p);
    const { envId } = EnvParams.parse(req.params);
    const kind = (req.body as { kind?: unknown } | null)?.kind === "test" ? "test" : "live";
    const created = await scoped(p, (tx) =>
      createSdkToken(tx, { orgId: p.orgId, environmentId: envId, kind }),
    );
    void reply.header("cache-control", "no-store");
    return reply.status(201).send(created); // the plaintext token is shown exactly once
  });

  app.get("/api/apps/:appId/environments/:envId/tokens", async (req) => {
    const p = await auth(req);
    const { envId } = EnvParams.parse(req.params);
    return scoped(p, async (tx) => ({ tokens: await listSdkTokens(tx, envId) }));
  });

  app.delete("/api/tokens/:id", async (req, reply) => {
    const p = await auth(req);
    requireAdmin(p);
    const { id } = IncidentParams.parse(req.params);
    await scoped(p, (tx) => revokeSdkToken(tx, id));
    return reply.status(204).send();
  });

  app.get("/api/apps/:appId/incidents", async (req) => {
    const p = await auth(req);
    const { appId } = AppParams.parse(req.params);
    const q = IncidentQuery.parse(req.query);
    const status = q.status
      ?.split(",")
      .filter((s): s is (typeof INCIDENT_STATUSES)[number] =>
        (INCIDENT_STATUSES as readonly string[]).includes(s),
      );
    return scoped(p, async (tx) => ({
      incidents: await listIncidents(tx, {
        appId,
        ...(q.env ? { environmentId: q.env } : {}),
        ...(status?.length ? { status } : {}),
      }),
    }));
  });

  app.get("/api/incidents/:id", async (req) => {
    const p = await auth(req);
    const { id } = IncidentParams.parse(req.params);
    return scoped(p, async (tx) => {
      const incident = await getIncident(tx, id);
      const vp = await findVirtualPatch(tx, incident.environmentId, incident.fingerprint);
      return {
        incident,
        virtualPatch: vp,
        timeline: await incidentTimeline(tx, id),
        detections: await listIncidentDetections(tx, id, 20),
        fixAttempts: await listFixAttempts(tx, id),
        // the agent's notes and best rejected patch when it could not finish (docs/07)
        suggestion: incident.status === "needs_human" ? await fixSuggestion(tx, id) : null,
      };
    });
  });

  app.post("/api/incidents/:id/ignore", async (req) => {
    const p = await auth(req);
    const { id } = IncidentParams.parse(req.params);
    const { reason } = IgnoreBody.parse(req.body);
    await scoped(p, async (tx) => {
      const inc = await getIncident(tx, id);
      await appendEvents(tx, {
        orgId: p.orgId,
        streamType: "incident",
        streamId: id,
        expectedVersion: inc.version,
        actor: `user:${p.userId}`,
        events: [{ type: "IncidentIgnored", payload: { reason, by: p.userId } }],
      });
      const vp = await findVirtualPatch(tx, inc.environmentId, inc.fingerprint);
      if (vp?.status === "active") {
        await appendEvents(tx, {
          orgId: p.orgId,
          streamType: "virtual_patch",
          streamId: vp.id,
          expectedVersion: vp.version,
          actor: `user:${p.userId}`,
          events: [{ type: "VirtualPatchLifted", payload: { reason: "manual" } }],
        });
      }
    });
    return { ok: true };
  });

  app.post("/api/incidents/:id/fix", async (req, reply) => {
    const p = await auth(req);
    const { id } = IncidentParams.parse(req.params);
    const { inc, settings } = await scoped(p, async (tx) => {
      const inc = await getIncident(tx, id); // visible to this org?
      return { inc, settings: await getAppSettings(tx, inc.appId) };
    });
    if (!settings.autoFixConsent) throw new ApiError("state_conflict", AUTO_FIX_CONSENT_REQUIRED);
    if (inc.status !== "open" && inc.status !== "needs_human") {
      throw new ApiError(
        "state_conflict",
        `A fix cannot start while the incident is ${inc.status}.`,
      );
    }
    await deps.jobs.send(
      QUEUES.fixStart,
      { orgId: p.orgId, incidentId: id, manual: true },
      { singletonKey: id },
    );
    return reply.status(202).send({ queued: true });
  });

  app.post("/api/incidents/:id/virtual-patch", async (req) => {
    const p = await auth(req);
    requireAdmin(p);
    const { id } = IncidentParams.parse(req.params);
    const { active } = VirtualPatchBody.parse(req.body);
    return scoped(p, async (tx) => {
      const inc = await getIncident(tx, id);
      const vp = await findVirtualPatch(tx, inc.environmentId, inc.fingerprint);
      const actor = `user:${p.userId}`;
      if (active && vp?.status !== "active") {
        await appendEvents(tx, {
          orgId: p.orgId,
          streamType: "virtual_patch",
          streamId: vp?.id ?? newId("vp"),
          expectedVersion: vp?.version ?? 0,
          actor,
          events: [
            {
              type: "VirtualPatchActivated",
              payload: {
                environmentId: inc.environmentId,
                fingerprint: inc.fingerprint,
                reason: "manual",
              },
            },
          ],
        });
      } else if (!active && vp?.status === "active") {
        await appendEvents(tx, {
          orgId: p.orgId,
          streamType: "virtual_patch",
          streamId: vp.id,
          expectedVersion: vp.version,
          actor,
          events: [{ type: "VirtualPatchLifted", payload: { reason: "manual" } }],
        });
      } else if (!active && !vp) {
        throw new ApiError("not_found", "no virtual patch for this incident");
      }
      return { virtualPatch: await findVirtualPatch(tx, inc.environmentId, inc.fingerprint) };
    });
  });

  app.get("/api/apps/:appId/instances", async (req) => {
    const p = await auth(req);
    const { appId } = AppParams.parse(req.params);
    return scoped(p, async (tx) => ({
      instances: await listInstances(
        tx,
        (await listEnvironments(tx, appId)).map((e) => e.id),
      ),
    }));
  });

  app.get("/api/apps/:appId/routes", async (req) => {
    const p = await auth(req);
    const { appId } = AppParams.parse(req.params);
    return scoped(p, async (tx) => ({
      routes: await listRoutes(
        tx,
        (await listEnvironments(tx, appId)).map((e) => e.id),
      ),
    }));
  });
}
