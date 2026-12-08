import { createHash } from "node:crypto";
import {
  appendEvents,
  type DetectionRow,
  getApp,
  getAppSettings,
  getIncident,
  type IncidentRow,
  listFixAttempts,
  listIncidentDetections,
  listInstances,
  type NewDomainEvent,
  streamVersion,
  withOrg,
} from "@patchborn/db";
import { type JobPayload, QUEUES } from "@patchborn/jobs";
import { type DetectorId, newId } from "@patchborn/shared";
import { FixReport } from "@patchborn/shared/schemas";
import type { WorkerDeps } from "../deps.js";
import {
  buildIncidentJson,
  buildOutcomeDescription,
  buildVerifySh,
  detectProject,
  FIX_RUBRIC,
  PLAYBOOKS,
} from "./bundle/index.js";
import { type FixDeps, MAX_AUTO_ATTEMPTS, MAX_TOTAL_ATTEMPTS } from "./context.js";
import { buildPrBody, openFixPullRequest, prTitle } from "./pr.js";
import { validatePatch } from "./validate.js";
import { decideVerdict } from "./verdict.js";

type FailureReason =
  | "patch_rejected"
  | "verification_failed"
  | "agent_refused"
  | "agent_error"
  | "budget_exceeded"
  | "cannot_fix"
  | "quota_exceeded";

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

/** Step 1: eligibility (docs/07 pipeline). */
async function prepare(
  deps: WorkerDeps,
  fix: FixDeps,
  job: JobPayload<typeof QUEUES.fixStart>,
): Promise<Prepared | string> {
  return withOrg(deps.db, { orgId: job.orgId }, async (tx) => {
    const incident = await getIncident(tx, job.incidentId);
    const app = await getApp(tx, incident.appId);
    const settings = await getAppSettings(tx, incident.appId);
    if (!app.repoFullName || !app.githubInstallationId || !app.defaultBranch)
      return "no repository connected";
    if (!job.manual && !settings.autoFix) return "auto-fix is off";
    if (incident.status !== "open" && !(job.manual && incident.status === "needs_human"))
      return `incident is ${incident.status}`;
    if (incident.autoFixPaused && !job.manual) return "auto-fix paused after a closed pull request";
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
  const p = await prepare(deps, fix, job);
  if (typeof p === "string") return { outcome: "skipped", reason: p };
  const scope = { orgId: job.orgId };
  const { incident, attemptNo, repo } = p;
  const fixAttemptId = newId("fix");

  const quota = await fix.quota.check(job.orgId);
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
    const sha =
      p.targetSha ??
      (await fix.github.branchHead(repo.installationId, repo.fullName, repo.defaultBranch));
    const read = (path: string) =>
      fix.github.getFile(repo.installationId, repo.fullName, path, sha);
    const [pkg, pnpmLock, yarnLock] = await Promise.all([
      read("package.json"),
      read("pnpm-lock.yaml"),
      read("yarn.lock"),
    ]);
    const project = detectProject(pkg, { pnpm: pnpmLock !== null, yarn: yarnLock !== null });
    if (!project)
      return fail(
        deps,
        job,
        fixAttemptId,
        attemptNo,
        "cannot_fix",
        "could not detect the repository's test command",
      );
    const repoName = repo.fullName.split("/")[1] as string;
    const mountPath = `/workspace/${repoName.replace(/[^A-Za-z0-9._-]/g, "-")}`;
    const token = await fix.github.mintToken(repo.installationId, {
      repositories: [repoName],
      permissions: { contents: "read" },
    });
    const sampleInput = (p.sample?.input ?? {}) as {
      source?: string;
      path?: string;
      snippet?: string;
    };

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), fix.sessionTimeoutMs);
    const run = await fix.runner
      .runFix(
        {
          incidentId: incident.id,
          attemptNo,
          repo: { fullName: repo.fullName, sha, readToken: token.token, mountPath },
          files: {
            incidentJson: buildIncidentJson(incident, p.sample, { sha, project }),
            playbookMd: PLAYBOOKS[incident.detector as DetectorId],
          },
          outcome: {
            description: buildOutcomeDescription(
              incident,
              { source: sampleInput.source ?? null, path: sampleInput.path ?? null },
              mountPath,
              p.previousFailure,
            ),
            rubric: FIX_RUBRIC,
            maxIterations: 3,
          },
        },
        { budgetUsd: fix.config.FIX_BUDGET_USD, signal: ac.signal },
      )
      .finally(() => clearTimeout(timer));
    await fixEvents([
      {
        type: "FixSessionCreated",
        payload: { sessionId: run.sessionId, agentVersion: run.agentVersion },
      },
      { type: "FixCostRecorded", payload: { listCostUsd: run.listCostUsd } },
    ]);
    if (run.status === "budget_exceeded")
      return fail(deps, job, fixAttemptId, attemptNo, "budget_exceeded", run.detail);
    if (run.status === "refused")
      return fail(deps, job, fixAttemptId, attemptNo, "agent_refused", run.detail);
    if (run.status !== "completed")
      return fail(deps, job, fixAttemptId, attemptNo, "agent_error", run.detail);

    const report = FixReport.safeParse(run.report ? safeJson(run.report) : null);
    if (report.success && report.data.status === "cannot_fix")
      return fail(deps, job, fixAttemptId, attemptNo, "cannot_fix", report.data.summary);
    if (!report.success)
      return reject(
        deps,
        job,
        fixAttemptId,
        attemptNo,
        fixEvents,
        "report_schema",
        "report.json missing or invalid",
      );
    if (!run.patch)
      return reject(
        deps,
        job,
        fixAttemptId,
        attemptNo,
        fixEvents,
        "patch_missing",
        "no fix.patch produced",
      );

    const appFrames = ((p.sample?.appFrames ?? []) as { file: string }[]).map((f) => f.file);
    const frame = incident.appFrame as { file?: string } | null;
    const valid = await validatePatch(run.patch, {
      callPath: [...(frame?.file ? [frame.file] : []), ...appFrames],
      testGlob: project.testGlob,
      readOriginal: read,
    });
    if (!valid.ok)
      return reject(deps, job, fixAttemptId, attemptNo, fixEvents, valid.check, valid.detail);
    await fixEvents([
      {
        type: "FixPatchProduced",
        payload: {
          patchSha256: createHash("sha256").update(run.patch).digest("hex"),
          filesChanged: valid.files.length,
          linesChanged: valid.changedLines,
        },
      },
    ]);

    const verifySh = buildVerifySh({
      repoMountPath: mountPath,
      sha,
      project,
      testFiles: valid.testFiles,
    });
    const v = await fix.runner.runVerification(
      {
        incidentId: incident.id,
        attemptNo,
        repo: { fullName: repo.fullName, sha, readToken: token.token, mountPath },
        patch: run.patch,
        verifySh,
      },
      { budgetUsd: fix.config.VERIFY_BUDGET_USD },
    );
    await fixEvents([
      {
        type: "FixSessionCreated",
        payload: { sessionId: v.sessionId, agentVersion: fix.config.VERIFIER_AGENT_VERSION },
      },
      { type: "FixCostRecorded", payload: { listCostUsd: v.listCostUsd } },
    ]);
    const verdict = decideVerdict(v.files, project.runner);
    if (verdict.verdict === "fail") {
      await fixEvents([{ type: "FixVerificationFailed", payload: { detail: verdict.reason } }]);
      return fail(deps, job, fixAttemptId, attemptNo, "verification_failed", verdict.reason);
    }
    await fixEvents([
      {
        type: "FixVerified",
        payload: {
          before: verdict.beforeCode,
          after: verdict.afterCode,
          baseline: verdict.baselineCode,
        },
      },
    ]);

    const pr = await openFixPullRequest(fix.github, {
      installationId: repo.installationId,
      repoFullName: repo.fullName,
      defaultBranch: repo.defaultBranch,
      targetSha: sha,
      incidentId: incident.id,
      attemptNo,
      files: valid.files,
      title: prTitle(incident, report.data),
      body: (baseNote) =>
        buildPrBody({
          incident,
          report: report.data,
          verify: verdict,
          testFiles: valid.testFiles,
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

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function reject(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.fixStart>,
  fixAttemptId: string,
  attemptNo: number,
  fixEvents: (e: NewDomainEvent[]) => Promise<unknown>,
  check: string,
  detail: string,
): Promise<FixStartResult> {
  await fixEvents([
    { type: "FixPatchRejected", payload: { check, detail: detail.slice(0, 2000) } },
  ]);
  return fail(deps, job, fixAttemptId, attemptNo, "patch_rejected", `${check}: ${detail}`);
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
