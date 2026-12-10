import {
  buildMonthlyReport,
  getOrgBilling,
  listApps,
  saveMonthlyReport,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import type { JobPayload, QUEUES } from "@patchborn/jobs";
import { limitsFor } from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";

/** The month before `now` as "YYYY-MM" (UTC). */
export function previousMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * `reports.monthly` (cron day 1): freezes last month's report for every app of every org
 * whose plan includes reports, before detection retention removes the underlying data.
 */
export async function handleMonthlyReports(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.reportsMonthly>,
): Promise<number> {
  const now = deps.now();
  const month = job.month ?? previousMonth(now);
  let n = 0;
  for (const orgId of await withSystem(deps.db, (tx) => system.listOrgIds(tx))) {
    n += await withOrg(deps.db, { orgId }, async (tx) => {
      const { plan } = await getOrgBilling(tx, orgId, now);
      if (!limitsFor(plan, deps.billingEnabled === true).monthlyReport) return 0;
      let saved = 0;
      for (const app of await listApps(tx)) {
        await saveMonthlyReport(tx, orgId, await buildMonthlyReport(tx, app.id, month, now));
        saved++;
      }
      return saved;
    });
  }
  deps.log.info("monthly reports generated", { month, reports: n });
  return n;
}
