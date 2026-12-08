/**
 * Incident state machine (docs/06 §Incident state machine). Pure; used by the projection
 * and by the worker to validate a transition before appending an event.
 */

export const INCIDENT_STATUSES = [
  "open",
  "fixing",
  "fix_proposed",
  "fix_merged",
  "verifying",
  "resolved",
  "ignored",
  "needs_human",
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** Incident-stream event types (docs/10). */
export type IncidentEventType =
  | "IncidentOpened"
  | "DetectionRecorded"
  | "IncidentIgnored"
  | "FixAttemptStarted"
  | "FixAttemptFailed"
  | "PullRequestOpened"
  | "PullRequestMerged"
  | "PullRequestClosed"
  | "FixDeployed"
  | "FixIneffective"
  | "IncidentResolved"
  | "IncidentReopened"
  | "NeedsHuman";

/** Thrown for a transition the state machine does not allow. */
export class IllegalTransitionError extends Error {
  override readonly name = "IllegalTransitionError";
  constructor(
    readonly from: IncidentStatus | null,
    readonly event: IncidentEventType,
  ) {
    super(`illegal incident transition: ${from ?? "(new)"} --${event}-->`);
  }
}

const ACTIVE: readonly IncidentStatus[] = [
  "open",
  "fixing",
  "fix_proposed",
  "fix_merged",
  "verifying",
  "needs_human",
];

/** Allowed source states and target state per event. `"same"` keeps the current status. */
const TRANSITIONS: Record<
  IncidentEventType,
  { from: readonly (IncidentStatus | null)[]; to: IncidentStatus | "same" }
> = {
  IncidentOpened: { from: [null], to: "open" },
  DetectionRecorded: { from: [...ACTIVE, "resolved", "ignored"], to: "same" },
  IncidentIgnored: { from: ACTIVE, to: "ignored" },
  FixAttemptStarted: { from: ["open", "needs_human"], to: "fixing" },
  FixAttemptFailed: { from: ["fixing"], to: "open" },
  NeedsHuman: { from: ["open", "fixing"], to: "needs_human" },
  PullRequestOpened: { from: ["fixing"], to: "fix_proposed" },
  PullRequestMerged: { from: ["fix_proposed"], to: "fix_merged" },
  PullRequestClosed: { from: ["fix_proposed"], to: "open" },
  FixDeployed: { from: ["fix_merged"], to: "verifying" },
  FixIneffective: { from: ["verifying"], to: "open" },
  IncidentResolved: { from: ["verifying"], to: "resolved" },
  IncidentReopened: { from: ["resolved"], to: "open" },
};

/** Status after applying `event` to an incident in status `from` (null = not yet created). */
export function nextIncidentStatus(
  from: IncidentStatus | null,
  event: IncidentEventType,
): IncidentStatus {
  const t = TRANSITIONS[event];
  if (!t.from.includes(from)) throw new IllegalTransitionError(from, event);
  if (t.to === "same") return from as IncidentStatus;
  return t.to;
}

/** True when `event` may be applied in status `from`. */
export function canTransition(from: IncidentStatus | null, event: IncidentEventType): boolean {
  return TRANSITIONS[event].from.includes(from);
}

/** Statuses in which a fingerprint has an "open" incident (unique per environment). */
export function isActiveStatus(status: IncidentStatus): boolean {
  return status !== "resolved" && status !== "ignored";
}
