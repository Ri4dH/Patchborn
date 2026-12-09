import type { DetectorId, IncidentStatus, Mode, Severity } from "@patchborn/shared";

/** Plain-language names first, jargon second (docs/02 §Copy guidelines). */
export const DETECTOR_COPY: Record<DetectorId, { plain: string; name: string }> = {
  sql_injection: {
    plain: "Someone tried to make your database run extra commands",
    name: "SQL injection",
  },
  shell_injection: {
    plain: "Someone tried to run their own commands on your server",
    name: "Shell injection",
  },
  path_traversal: {
    plain: "Someone tried to read files outside the folder your app allows",
    name: "Path traversal",
  },
  ssrf: {
    plain: "Someone tried to make your server call an internal address",
    name: "Server-side request forgery (SSRF)",
  },
  nosql_injection: {
    plain:
      "Someone tried to change a database query to read or change records they should not reach",
    name: "NoSQL injection (MongoDB)",
  },
  prompt_injection: {
    plain: "Someone tried to take over your AI feature with instructions hidden in their message",
    name: "Prompt injection (watch only)",
  },
};

export const STATUS_COPY: Record<
  IncidentStatus,
  { label: string; next: string; tone: "red" | "amber" | "blue" | "green" | "slate" }
> = {
  open: {
    label: "Open",
    next: "Patchborn will try to write a fix if auto-fix is on.",
    tone: "red",
  },
  fixing: {
    label: "Fix in progress",
    next: "The fix agent is writing and testing a patch.",
    tone: "amber",
  },
  fix_proposed: { label: "Fix proposed", next: "Review and merge the pull request.", tone: "blue" },
  fix_merged: { label: "Fix merged", next: "Waiting for the fix to be deployed.", tone: "blue" },
  verifying: {
    label: "Verifying",
    next: "Watching for attacks during the quiet period.",
    tone: "blue",
  },
  resolved: { label: "Resolved", next: "No action needed.", tone: "green" },
  ignored: { label: "Ignored", next: "Marked as a false positive.", tone: "slate" },
  needs_human: {
    label: "Needs you",
    next: "The agent could not fix this alone; see its notes.",
    tone: "amber",
  },
};

export const SEVERITY_TONE: Record<Severity, "red" | "amber" | "blue" | "slate"> = {
  critical: "red",
  high: "amber",
  medium: "blue",
  low: "slate",
};

export function modeLabel(mode: Mode): string {
  return mode === "block" ? "Blocking" : mode === "monitor" ? "Watching only" : "Off";
}

/** "3 minutes ago" style relative time. */
export function timeAgo(iso: string | Date, now: Date = new Date()): string {
  const t = typeof iso === "string" ? new Date(iso) : iso;
  const s = Math.round((now.getTime() - t.getTime()) / 1000);
  if (s < 60) return "just now";
  const units: [number, string][] = [
    [60, "minute"],
    [3600, "hour"],
    [86400, "day"],
  ];
  let out = "";
  for (const [div, name] of units) {
    const v = Math.floor(s / div);
    if (v >= 1) out = `${v} ${name}${v === 1 ? "" : "s"} ago`;
  }
  return out;
}

/** What the timeline shows for each domain event. */
export function eventCopy(type: string): string {
  const map: Record<string, string> = {
    IncidentOpened: "Incident opened",
    DetectionRecorded: "Attacks recorded",
    IncidentIgnored: "Marked as false positive",
    FixAttemptStarted: "Fix attempt started",
    FixAttemptFailed: "Fix attempt failed",
    PullRequestOpened: "Pull request opened",
    PullRequestMerged: "Pull request merged",
    PullRequestClosed: "Pull request closed without merging",
    FixDeployed: "Fix deployed",
    FixIneffective: "Attack seen after the fix: reopened",
    IncidentResolved: "Resolved",
    IncidentReopened: "Reopened (regression)",
    NeedsHuman: "Needs a human",
    VirtualPatchActivated: "Virtual patch on: this code path is blocked",
    VirtualPatchLifted: "Virtual patch lifted",
    FixSessionCreated: "Fix agent session started",
    FixPatchProduced: "Patch produced",
    FixPatchRejected: "Patch rejected by safety checks",
    FixVerified: "Fix verified in a sandbox",
    FixVerificationFailed: "Fix verification failed",
    FixCostRecorded: "Fix cost recorded",
  };
  return map[type] ?? type;
}

/** Why a fix attempt failed, in plain language (docs/02 §Copy guidelines). */
export const FAILURE_COPY: Record<string, string> = {
  patch_rejected: "The proposed change did not pass our safety checks, so we did not open a PR.",
  verification_failed:
    "The proposed fix did not pass verification (the replay test or your test suite).",
  agent_refused: "The fix agent declined this task.",
  agent_error: "The fix agent ran into an error.",
  budget_exceeded: "The attempt hit its cost limit before finishing.",
  cannot_fix: "The agent could not find a safe fix on its own.",
  quota_exceeded: "Your plan's fix limit for this month is used up.",
};

export function failureCopy(reason: string | null): string {
  return (reason && FAILURE_COPY[reason]) ?? "The attempt did not finish.";
}

/** A human can start a fix attempt from these statuses. */
export function canStartFix(status: string): boolean {
  return status === "open" || status === "needs_human";
}

/** Days an app watches before the dashboard suggests block mode (docs/02 F6). */
export const SUGGEST_BLOCK_AFTER_DAYS = 7;

/**
 * Banner text suggesting block mode once an app has watched for 7 days and some detector is
 * still in watch-only mode; null otherwise.
 */
export function blockSuggestion(
  createdAt: string,
  modes: Record<string, string>,
  now = new Date(),
): string | null {
  const days = Math.floor((now.getTime() - new Date(createdAt).getTime()) / 86_400_000);
  const watching = Object.values(modes).filter((m) => m === "monitor").length;
  if (days < SUGGEST_BLOCK_AFTER_DAYS || watching === 0) return null;
  return `This app has been in watch-only mode for ${days} days. If the incidents so far are real attacks (not false positives), switch to Block in Settings so attacks are stopped, not only reported.`;
}
