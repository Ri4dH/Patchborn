import { system, withSystem } from "@patchborn/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import type { SessionUser } from "../auth.js";
import { ApiError } from "../errors.js";

/** Admin actions require a session created within this window (re-auth, docs/09). */
export const FRESH_SESSION_MS = 15 * 60_000;

const KillSwitchBody = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});

/**
 * Platform admin endpoints (docs/06 §Global kill switch, docs/09): only listed admins, only
 * with a fresh session, only from the dashboard origin; every use is audited.
 */
export function registerAdminRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const dashboard = deps.dashboard;
  if (!dashboard) return;
  const admins = new Set(dashboard.platformAdmins ?? []);

  async function admin(req: FastifyRequest, mutation: boolean): Promise<SessionUser> {
    if (mutation && req.headers.origin !== dashboard?.origin)
      throw new ApiError("forbidden", "cross-origin request rejected");
    const user = await dashboard?.sessions.resolve(req.headers);
    if (!user) throw new ApiError("invalid_token", "sign in required");
    if (!admins.has(user.userId)) throw new ApiError("forbidden", "platform admin only");
    if (mutation && deps.now() - user.sessionCreatedAt.getTime() > FRESH_SESSION_MS) {
      throw new ApiError("forbidden", "sign in again to confirm this action");
    }
    return user;
  }

  app.get("/api/admin/kill-switch", async (req) => {
    await admin(req, false);
    return withSystem(deps.db, async (tx) => ({
      enabled: await system.getGlobalKillSwitch(tx),
      audit: await system.listAdminAudit(tx, 20),
    }));
  });

  app.post("/api/admin/kill-switch", async (req) => {
    const user = await admin(req, true);
    const { enabled, reason } = KillSwitchBody.parse(req.body);
    const actor = `user:${user.userId}`;
    await withSystem(deps.db, async (tx) => {
      await system.setGlobalKillSwitch(tx, enabled, actor);
      await system.auditAdminAction(tx, actor, enabled ? "kill_switch.on" : "kill_switch.off", {
        reason,
        email: user.email,
      });
    });
    req.log.warn({ actor, enabled }, "global kill switch changed");
    return { enabled };
  });
}
