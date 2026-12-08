import { describe, expect, it } from "vitest";
import { AppSettings, AppSettingsPatch, defaultAppSettings } from "../src/schemas/settings.js";

describe("AppSettings", () => {
  it("defaults: monitor everywhere, auto-shield on, auto-fix off, 24h quiet period", () => {
    const s = defaultAppSettings();
    expect(Object.values(s.modes).every((m) => m === "monitor")).toBe(true);
    expect(s).toMatchObject({
      autoShield: true,
      autoFix: false,
      quietPeriodHours: 24,
      sampleRate: 1,
      retentionDays: 7,
    });
  });

  it("validates allowlist hosts and rejects unknown values", () => {
    expect(AppSettings.safeParse({ ssrfAllowlist: ["*.partner.com", "10.0.0.5"] }).success).toBe(
      true,
    );
    expect(AppSettings.safeParse({ ssrfAllowlist: ["http://x"] }).success).toBe(false);
    expect(AppSettings.safeParse({ retentionDays: 14 }).success).toBe(false);
    expect(AppSettingsPatch.parse({ autoFix: true })).toEqual({ autoFix: true });
  });
});
