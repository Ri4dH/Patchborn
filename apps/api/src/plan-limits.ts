import { countApps, getOrgBilling, type Tx } from "@patchborn/db";
import { PLAN_LIMITS, type Plan } from "@patchborn/shared";
import type { AppSettingsPatch } from "@patchborn/shared/schemas";
import { ApiError } from "./errors.js";

const PLAN_NAME: Record<Plan, string> = { free: "Free", pro: "Pro", team: "Team" };

function upgradeTo(test: (p: Plan) => boolean): string {
  const p = (["pro", "team"] as const).find(test);
  return p ? ` Upgrade to ${PLAN_NAME[p]} to get it.` : "";
}

/** 402 plan_limit unless the org's plan allows one more app (docs/06 §Plan enforcement). */
export async function assertCanCreateApp(
  tx: Tx,
  orgId: string,
  now: Date,
  billingEnabled: boolean,
): Promise<void> {
  if (!billingEnabled) return; // self-hosted: no limits (ADR-0033)
  const { plan } = await getOrgBilling(tx, orgId, now);
  const max = PLAN_LIMITS[plan].maxApps;
  if (max !== null && (await countApps(tx, orgId)) >= max) {
    throw new ApiError(
      "plan_limit",
      `The ${PLAN_NAME[plan]} plan includes ${max} app${max === 1 ? "" : "s"}.${upgradeTo((p) => PLAN_LIMITS[p].maxApps === null || (PLAN_LIMITS[p].maxApps ?? 0) > max)}`,
    );
  }
}

/** Settings that depend on the plan: retention and Slack (docs/02 §Plans and limits). */
export async function assertSettingsAllowed(
  tx: Tx,
  orgId: string,
  patch: AppSettingsPatch,
  now: Date,
  billingEnabled: boolean,
): Promise<void> {
  if (!billingEnabled) return; // self-hosted: no limits (ADR-0033)
  const { plan } = await getOrgBilling(tx, orgId, now);
  const limits = PLAN_LIMITS[plan];
  if (patch.retentionDays !== undefined && patch.retentionDays > limits.maxRetentionDays) {
    throw new ApiError(
      "plan_limit",
      `The ${PLAN_NAME[plan]} plan keeps events for up to ${limits.maxRetentionDays} days.${upgradeTo((p) => PLAN_LIMITS[p].maxRetentionDays >= (patch.retentionDays ?? 0))}`,
    );
  }
  if (patch.notifications?.slackWebhookUrl && !limits.slack) {
    throw new ApiError(
      "plan_limit",
      `Slack notifications are not part of the ${PLAN_NAME[plan]} plan.${upgradeTo((p) => PLAN_LIMITS[p].slack)}`,
    );
  }
}
