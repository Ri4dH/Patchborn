import { DETECTOR_IDS, INCIDENT_STATUSES } from "@patchborn/shared";
import { describe, expect, it } from "vitest";
import { DETECTOR_COPY, eventCopy, modeLabel, STATUS_COPY, timeAgo } from "../lib/copy";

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
});
