import { countFixPrsSince, type Db, getOrgBilling, withOrg } from "@patchborn/db";
import { PLAN_LIMITS } from "@patchborn/shared";
import type { FixQuota } from "./context.js";

const NAMES = { free: "Free", pro: "Pro", team: "Team" } as const;

/**
 * Fix PR quota from the org's plan (docs/02, docs/06 §Plan enforcement): PRs opened this
 * billing period, per app on Pro, pooled across the org on Free and Team.
 */
export class DbFixQuota implements FixQuota {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
  ) {}

  async check(orgId: string, appId: string): Promise<string | null> {
    return withOrg(this.db, { orgId }, async (tx) => {
      const b = await getOrgBilling(tx, orgId, this.now());
      const { per, limit } = PLAN_LIMITS[b.plan].fixPrs;
      const used = await countFixPrsSince(
        tx,
        orgId,
        b.periodStart,
        per === "app" ? appId : undefined,
      );
      if (used < limit) return null;
      const scope = per === "app" ? "for this app " : "";
      return `The ${NAMES[b.plan]} plan includes ${limit} fix PR${limit === 1 ? "" : "s"} ${scope}per month, and they are used up; upgrade to get more fixes`;
    });
  }
}
