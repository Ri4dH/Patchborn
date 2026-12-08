import { describe, expect, it } from "vitest";
import {
  canTransition,
  IllegalTransitionError,
  INCIDENT_STATUSES,
  type IncidentEventType,
  type IncidentStatus,
  nextIncidentStatus,
} from "../src/incident-state.js";

const LEGAL: [IncidentStatus | null, IncidentEventType, IncidentStatus][] = [
  [null, "IncidentOpened", "open"],
  ["open", "DetectionRecorded", "open"],
  ["verifying", "DetectionRecorded", "verifying"],
  ["open", "FixAttemptStarted", "fixing"],
  ["needs_human", "FixAttemptStarted", "fixing"],
  ["fixing", "FixAttemptFailed", "open"],
  ["fixing", "NeedsHuman", "needs_human"],
  ["open", "NeedsHuman", "needs_human"],
  ["fixing", "PullRequestOpened", "fix_proposed"],
  ["fix_proposed", "PullRequestMerged", "fix_merged"],
  ["fix_proposed", "PullRequestClosed", "open"],
  ["fix_merged", "FixDeployed", "verifying"],
  ["verifying", "FixIneffective", "open"],
  ["verifying", "IncidentResolved", "resolved"],
  ["resolved", "IncidentReopened", "open"],
  ["open", "IncidentIgnored", "ignored"],
  ["fix_proposed", "IncidentIgnored", "ignored"],
];

describe("incident state machine (docs/06)", () => {
  it.each(LEGAL)("%s --%s--> %s", (from, event, to) => {
    expect(nextIncidentStatus(from, event)).toBe(to);
    expect(canTransition(from, event)).toBe(true);
  });

  it.each<[IncidentStatus | null, IncidentEventType]>([
    ["open", "IncidentOpened"],
    [null, "DetectionRecorded"],
    ["open", "PullRequestOpened"],
    ["open", "PullRequestMerged"],
    ["fixing", "FixDeployed"],
    ["fix_merged", "IncidentResolved"],
    ["resolved", "FixAttemptStarted"],
    ["ignored", "IncidentReopened"],
    ["resolved", "IncidentIgnored"],
    ["verifying", "FixAttemptStarted"],
  ])("rejects %s --%s-->", (from, event) => {
    expect(() => nextIncidentStatus(from, event)).toThrow(IllegalTransitionError);
    expect(canTransition(from, event)).toBe(false);
  });

  it("every status is reachable from a new incident", () => {
    const seen = new Set<IncidentStatus>();
    for (const [, , to] of LEGAL) seen.add(to);
    expect([...seen].sort()).toEqual([...INCIDENT_STATUSES].sort());
  });
});
