import {
  appendEvents,
  countRunningFixes,
  type DetectionRow,
  getApp,
  getAppSettings,
  getIncident,
  type IncidentRow,
  listFixAttempts,
  listIncidentDetections,
  listInstances,
  type NewDomainEvent,
  saveFixOutputs,
  streamVersion,
  withOrg,
} from "@patchborn/db";
import { type JobPayload, QUEUES } from "@patchborn/jobs";
import { newId } from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";
import { type FailureReason, runFixAttempt } from "./attempt.js";
import { type FixDeps, MAX_AUTO_ATTEMPTS, MAX_TOTAL_ATTEMPTS } from "./context.js";
import { buildPrBody, openFixPullRequest, prTitle } from "./pr.js";

export type FixStartResult =
  | { outcome: "skipped"; reason: string }
  | { outcome: "pr_opened"; prUrl: string; attemptNo: number }
  | {
      outcome: "failed";
      reason: FailureReason;
      detail: string;
      attemptNo: number;
      retrying: boolean;
    };

interface Prepared {
  incident: IncidentRow;
  attemptNo: number;
  repo: { fullName: string; defaultBranch: string; installationId: number };
  quietPeriodHours: number;
  sample: DetectionRow | null;
  previousFailure: string | null;
  targetSha: string | null;
}

const DEFERRED = "deferred";
/** Retry delay when an app is at settings.maxConcurrentFixes. */
export const DEFER_SEC = 300;

/** Step 1: eligibility (docs/07 pipeline). */
async function prepare(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.fixStart>,
): Promise<Prepared | string> {
  return withOrg(deps.db, { orgId: job.orgId }, async (tx) => {
    const incident = await getIncident(tx, job.incidentId);
    const app = await getApp(tx, incident.appId);
    const settings = await getAppSettings(tx, incident.appId);
    if (!app.repoFullName || !app.githubInstallationId || !app.defaultBranch)
      return "no repository connected";
    if (!settings.autoFixConsent) return "no consent to code processing (auto-fix settings)";
    if (!job.manual && !settings.autoFix) return "auto-fix is off";
    if (incident.status !== "open" && !(job.manual && incident.status === "needs_human"))
      return `incident is ${incident.status}`;
    if (incident.autoFixPaused && !job.manual) return "auto-fix paused after a closed pull request";
    const running = await countRunningFixes(tx, incident.appId);
    if (running >= settings.maxConcurrentFixes)
      return `${DEFERRED}: ${running} fix(es) already running`;
    const attempts = await listFixAttempts(tx, incident.id);
    const attemptNo = attempts.length + 1;
    if (attemptNo > (job.manual ? MAX_TOTAL_ATTEMPTS : MAX_AUTO_ATTEMPTS))
      return "attempt limit reached";
    const last = attempts.at(-1);
    const instances = await listInstances(tx, [incident.environmentId]);
    const deployed = instances.find((i) => /^[0-9a-f]{7,64}$/.test(i.gitSha))?.gitSha ?? null;
    const [sample] = await listIncidentDetections(tx, incident.id, 1);
    return {
      incident,
      attemptNo,
      repo: {
        fullName: app.repoFullName,
        defaultBranch: app.defaultBranch,
        installationId: app.githubInstallationId,
      },
      quietPeriodHours: settings.quietPeriodHours,
      sample: sample ?? null,
      previousFailure:
        last?.status === "failed" ? `${last.failureReason}: ${last.failureDetail ?? ""}` : null,
      targetSha: deployed,
    };
  });
}

/**
 * `fix.start` (docs/07 §Pipeline): eligibility → target SHA → bundle → read-only token →
 * fixer session → validation → verifier session → PR. Every step appends domain events;
 * failures retry once with the reason, then become needs_human.
 */
export async function handleFixStart(
  deps: WorkerDeps,
  fix: FixDeps,
  job: JobPayload<typeof QUEUES.fixStart>,
): Promise<FixStartResult> {
  const p = await prepare(deps, job);
  if (typeof p === "string") {
    // at the app's concurrency limit: try again later instead of dropping the incident
    if (p.startsWith(DEFERRED)) {
      await deps.jobs.send(QUEUES.fixStart, job, {
        singletonKey: job.incidentId,
        startAfterSec: DEFER_SEC,
      });
    }
    return { outcome: "skipped", reason: p };
  }
  const scope = { orgId: job.orgId };
  const { incident, attemptNo, repo } = p;
  const fixAttemptId = newId("fix");

  const quota = await fix.quota.check(job.orgId, incident.appId);
  // FixAttemptStarted creates the fix_attempts row; a concurrent start loses on the version check
  await withOrg(deps.db, scope, (tx) =>
    appendEvents(tx, {
      orgId: job.orgId,
      streamType: "incident",
      streamId: incident.id,
      expectedVersion: incident.version,
      actor: job.manual ? "agent" : "system",
      events: [{ type: "FixAttemptStarted", payload: { fixAttemptId, attemptNo } }],
    }),
  );
  if (quota !== null) return fail(deps, job, fixAttemptId, attemptNo, "quota_exceeded", quota);

  const fixEvents = async (events: NewDomainEvent[]) =>
    withOrg(deps.db, scope, async (tx) =>
      appendEvents(tx, {
        orgId: job.orgId,
        streamType: "fix_attempt",
        streamId: fixAttemptId,
        expectedVersion: await streamVersion(tx, "fix_attempt", fixAttemptId),
        actor: "agent",
        events,
      }),
    );

  try {
    const r = await runFixAttempt(fix, p, fixEvents);
    if (r.outputs.report || r.outputs.patch) {
      await withOrg(deps.db, scope, (tx) =>
        saveFixOutputs(tx, {
          fixAttemptId,
          orgId: job.orgId,
          incidentId: incident.id,
          report: r.outputs.report,
          patch: r.outputs.patch,
          patchStage: r.outputs.stage,
        }),
      );
    }
    if (!r.ok) return fail(deps, job, fixAttemptId, attemptNo, r.reason, r.detail);
    const sampleInput = (p.sample?.input ?? {}) as {
      source?: string;
      path?: string;
      snippet?: string;
    };
    const pr = await openFixPullRequest(fix.github, {
      installationId: repo.installationId,
      repoFullName: repo.fullName,
      defaultBranch: repo.defaultBranch,
      targetSha: r.sha,
      incidentId: incident.id,
      attemptNo,
      files: r.files,
      title: prTitle(incident, r.report),
      body: (baseNote) =>
        buildPrBody({
          incident,
          report: r.report,
          verify: r.verdict,
          testFiles: r.testFiles,
          inputSource: `${sampleInput.source ?? "?"}.${sampleInput.path ?? "?"}`,
          redactedPayload: sampleInput.snippet ?? "",
          quietPeriodHours: p.quietPeriodHours,
          dashboardUrl: `${deps.dashboardOrigin}/incidents/${incident.id}`,
          baseNote,
        }),
    });
    await withOrg(deps.db, scope, async (tx) => {
      const current = await getIncident(tx, incident.id);
      await appendEvents(tx, {
        orgId: job.orgId,
        streamType: "incident",
        streamId: incident.id,
        expectedVersion: current.version,
        actor: "system",
        events: [
          {
            type: "PullRequestOpened",
            payload: {
              fixAttemptId,
              prNumber: pr.number,
              prUrl: pr.url,
              branch: pr.branch,
              headSha: pr.headSha,
            },
          },
        ],
      });
    });
    await deps.jobs.send(QUEUES.notify, {
      orgId: job.orgId,
      incidentId: incident.id,
      kind: "fix_proposed",
    });
    return { outcome: "pr_opened", prUrl: pr.url, attemptNo };
  } catch (err) {
    deps.log.warn("fix attempt crashed", {
      incidentId: incident.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail(
      deps,
      job,
      fixAttemptId,
      attemptNo,
      "agent_error",
      err instanceof Error ? err.message.slice(0, 500) : "unexpected error",
    );
  }
}

/**
 * Records the failure; retries once automatically (with the reason in the next outcome) unless
 * the agent refused or the quota is exhausted, otherwise moves the incident to needs_human.
 */
async function fail(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.fixStart>,
  fixAttemptId: string,
  attemptNo: number,
  reason: FailureReason,
  detail: string,
): Promise<FixStartResult> {
  const retrying =
    attemptNo < MAX_AUTO_ATTEMPTS &&
    reason !== "agent_refused" &&
    reason !== "quota_exceeded" &&
    reason !== "cannot_fix";
  await withOrg(deps.db, { orgId: job.orgId }, async (tx) => {
    const inc = await getIncident(tx, job.incidentId);
    const events: NewDomainEvent[] = [
      {
        type: "FixAttemptFailed",
        payload: { fixAttemptId, reason, detail: detail.slice(0, 2000) },
      },
    ];
    if (!retrying)
      events.push({ type: "NeedsHuman", payload: { reason: humanReason(reason, detail) } });
    await appendEvents(tx, {
      orgId: job.orgId,
      streamType: "incident",
      streamId: inc.id,
      expectedVersion: inc.version,
      actor: "system",
      events,
    });
  });
  if (retrying)
    await deps.jobs.send(
      QUEUES.fixStart,
      { orgId: job.orgId, incidentId: job.incidentId, manual: job.manual },
      { singletonKey: job.incidentId },
    );
  else
    await deps.jobs.send(QUEUES.notify, {
      orgId: job.orgId,
      incidentId: job.incidentId,
      kind: "needs_human",
    });
  return { outcome: "failed", reason, detail, attemptNo, retrying };
}

function humanReason(reason: FailureReason, detail: string): string {
  const text: Record<FailureReason, string> = {
    patch_rejected: "The proposed patch did not pass the safety checks",
    verification_failed: "The proposed fix did not pass verification",
    agent_refused: "The fix agent declined this task",
    agent_error: "The fix agent ran into an error",
    budget_exceeded: "The fix attempt hit its cost budget",
    cannot_fix: "The fix agent could not find a safe fix",
    quota_exceeded: "Your plan's fix quota for this period is used up; upgrade to get more fixes",
  };
  return `${text[reason]}: ${detail}`.slice(0, 500);
}
