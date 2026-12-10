import {
  buildMonthlyReport,
  getApp,
  getMonthlyReport,
  getOrgBilling,
  withOrg,
} from "@patchborn/db";
import { reportPdf } from "@patchborn/reports";
import { limitsFor } from "@patchborn/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { dashboardPrincipal } from "../plugins/session.js";

const Params = z.object({
  appId: z.string().min(1).max(64),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});
const Query = z.object({ format: z.enum(["json", "pdf"]).default("json") });

/** Monthly report (docs/02 F5, docs/06): frozen snapshot for finished months, live otherwise. */
export function registerReportRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const dashboard = deps.dashboard;
  if (!dashboard) return;
  app.get("/api/apps/:appId/reports/:month", async (req, reply) => {
    const p = await dashboardPrincipal(req, deps.db, dashboard.sessions, dashboard.origin);
    const { appId, month } = Params.parse(req.params);
    const { format } = Query.parse(req.query);
    const now = new Date(deps.now());
    if (month > now.toISOString().slice(0, 7))
      throw new ApiError("validation_failed", "That month has not started yet.");
    const report = await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, async (tx) => {
      await getApp(tx, appId); // 404 for other orgs' apps
      const { plan } = await getOrgBilling(tx, p.orgId, now);
      if (!limitsFor(plan, deps.env.billingEnabled === true).monthlyReport)
        throw new ApiError("plan_limit", "Monthly reports are part of the Pro and Team plans.");
      return (
        (await getMonthlyReport(tx, appId, month)) ??
        (await buildMonthlyReport(tx, appId, month, now))
      );
    });
    if (format === "pdf") {
      const name = `${report.appName.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}-${month}.pdf`;
      return reply
        .header("content-type", "application/pdf")
        .header("content-disposition", `attachment; filename="${name}"`)
        .header("cache-control", "private, no-store")
        .send(reportPdf(report));
    }
    return report;
  });
}
