/**
 * Plans and limits (docs/02 §Plans and limits). Only enforced when billing is enabled
 * (`BILLING_ENABLED=true`); a self-hosted install has no limits (ADR-0033). Never enforced
 * in the SDK.
 */
export const PLANS = ["free", "pro", "team"] as const;
export type Plan = (typeof PLANS)[number];

export interface PlanLimits {
  /** Max apps per org (null = unlimited; Pro bills per app). */
  maxApps: number | null;
  /** Fix PRs per billing period: per app or pooled across the org. */
  fixPrs: { per: "app" | "org"; limit: number | null };
  /** Longest detection retention allowed (days). */
  maxRetentionDays: 7 | 30 | 90;
  slack: boolean;
  selfAttack: boolean;
  monthlyReport: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: {
    maxApps: 1,
    fixPrs: { per: "org", limit: 1 },
    maxRetentionDays: 7,
    slack: false,
    selfAttack: false,
    monthlyReport: false,
  },
  pro: {
    maxApps: null,
    fixPrs: { per: "app", limit: 20 },
    maxRetentionDays: 30,
    slack: false,
    selfAttack: true,
    monthlyReport: true,
  },
  team: {
    maxApps: 20,
    fixPrs: { per: "org", limit: 100 },
    maxRetentionDays: 90,
    slack: true,
    selfAttack: true,
    monthlyReport: true,
  },
};

/** Unknown values (e.g. a removed plan) fall back to free. */
export function planOf(value: string | null | undefined): Plan {
  return (PLANS as readonly string[]).includes(value ?? "") ? (value as Plan) : "free";
}

/**
 * Start of the current billing period: the subscription's period for paid plans, else the
 * calendar month (UTC).
 */
export function billingPeriodStart(now: Date, subscriptionPeriodStart: Date | null): Date {
  if (subscriptionPeriodStart && subscriptionPeriodStart <= now) return subscriptionPeriodStart;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Self-hosted (billing off, the default): everything unlocked. */
export const SELF_HOSTED_LIMITS: PlanLimits = {
  maxApps: null,
  fixPrs: { per: "org", limit: null },
  maxRetentionDays: 90,
  slack: true,
  selfAttack: true,
  monthlyReport: true,
};

/** Effective limits: the plan's when billing is enabled, otherwise none (self-hosted). */
export function limitsFor(plan: Plan, billingEnabled: boolean): PlanLimits {
  return billingEnabled ? PLAN_LIMITS[plan] : SELF_HOSTED_LIMITS;
}
