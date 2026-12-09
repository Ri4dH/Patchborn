import { DETECTOR_IDS, INCIDENT_STATUSES } from "@patchborn/shared";
import { describe, expect, it } from "vitest";
import {
  blockSuggestion,
  canStartFix,
  DETECTOR_COPY,
  eventCopy,
  failureCopy,
  modeLabel,
  STATUS_COPY,
  timeAgo,
} from "../lib/copy";

describe("dashboard copy (docs/02 §Copy guidelines)", () => {
  it("has plain language for every detector and status", () => {
    for (const d of DETECTOR_IDS) expect(DETECTOR_COPY[d].plain).toMatch(/^Someone tried/);
    for (const s of INCIDENT_STATUSES) expect(STATUS_COPY[s].next.length).toBeGreaterThan(5);
  });

  it("formats modes, events and relative times", () => {
    expect(modeLabel("monitor")).toBe("Watching only");
    expect(eventCopy("VirtualPatchActivated")).toMatch(/blocked/);
    const now = new Date("2026-12-08T12:00:00Z");
    expect(timeAgo("2026-12-08T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-12-08T11:57:00Z", now)).toBe("3 minutes ago");
    expect(timeAgo("2026-12-07T12:00:00Z", now)).toBe("1 day ago");
  });

  it("explains every fix failure reason and when a fix can be started (M4.10)", () => {
    for (const r of [
      "patch_rejected",
      "verification_failed",
      "agent_refused",
      "agent_error",
      "budget_exceeded",
      "cannot_fix",
      "quota_exceeded",
    ]) {
      expect(failureCopy(r)).not.toBe(failureCopy(null));
    }
    expect(canStartFix("needs_human")).toBe(true);
    expect(canStartFix("open")).toBe(true);
    expect(canStartFix("fixing")).toBe(false);
    expect(canStartFix("fix_proposed")).toBe(false);
  });

  it("suggests block mode after 7 days of watching only (M5.5)", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const modes = { sql_injection: "monitor", ssrf: "block" };
    expect(blockSuggestion("2026-12-05T00:00:00Z", modes, now)).toBeNull();
    expect(blockSuggestion("2026-11-30T00:00:00Z", modes, now)).toMatch(
      /watch-only mode for 8 days/,
    );
    expect(blockSuggestion("2026-11-01T00:00:00Z", { sql_injection: "block" }, now)).toBeNull();
  });
});
