import { describe, expect, it } from "vitest";
import { billingPeriodStart, PLAN_LIMITS, planOf } from "../src/plans.js";

describe("plans (docs/02 §Plans and limits)", () => {
  it("matches the product table", () => {
    expect(PLAN_LIMITS.free).toMatchObject({
      maxApps: 1,
      fixPrs: { per: "org", limit: 1 },
      maxRetentionDays: 7,
      slack: false,
    });
    expect(PLAN_LIMITS.pro).toMatchObject({
      maxApps: null,
      fixPrs: { per: "app", limit: 20 },
      maxRetentionDays: 30,
      selfAttack: true,
    });
    expect(PLAN_LIMITS.team).toMatchObject({
      maxApps: 20,
      fixPrs: { per: "org", limit: 100 },
      maxRetentionDays: 90,
      slack: true,
    });
  });

  it("unknown plans are free; periods fall back to the calendar month", () => {
    expect(planOf("enterprise")).toBe("free");
    expect(planOf(null)).toBe("free");
    const now = new Date("2026-12-08T10:00:00Z");
    expect(billingPeriodStart(now, null).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(billingPeriodStart(now, new Date("2026-11-20T00:00:00Z")).toISOString()).toBe(
      "2026-11-20T00:00:00.000Z",
    );
    expect(billingPeriodStart(now, new Date("2027-01-01T00:00:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });

  it("self-hosted (billing off) unlocks everything (ADR-0033)", async () => {
    const { limitsFor, SELF_HOSTED_LIMITS } = await import("../src/plans.js");
    expect(limitsFor("free", false)).toBe(SELF_HOSTED_LIMITS);
    expect(SELF_HOSTED_LIMITS).toMatchObject({
      maxApps: null,
      fixPrs: { limit: null },
      slack: true,
      selfAttack: true,
      monthlyReport: true,
    });
    expect(limitsFor("free", true)).toBe(PLAN_LIMITS.free);
  });
});
