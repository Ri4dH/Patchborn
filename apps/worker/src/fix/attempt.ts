import { createHash } from "node:crypto";
import type { DetectionRow, IncidentRow, NewDomainEvent } from "@patchborn/db";
import type { DetectorId } from "@patchborn/shared";
import { FixReport, type VerifyResult } from "@patchborn/shared/schemas";
import {
  buildIncidentJson,
  buildOutcomeDescription,
  buildVerifySh,
  detectProject,
  FIX_RUBRIC,
  PLAYBOOKS,
  type ProjectInfo,
} from "./bundle/index.js";
import type { FixDeps } from "./context.js";
import type { FileDiff } from "./diff.js";
import { validatePatch } from "./validate.js";
import { decideVerdict } from "./verdict.js";

/** Failure reasons of a fix attempt (docs/10 FixAttemptFailed). */
export type FailureReason =
  | "patch_rejected"
  | "verification_failed"
  | "agent_refused"
  | "agent_error"
  | "budget_exceeded"
  | "cannot_fix"
  | "quota_exceeded";

/** What one attempt needs, independent of how it was scheduled (job or eval). */
export interface AttemptInput {
  incident: IncidentRow;
  sample: DetectionRow | null;
  attemptNo: number;
  repo: { fullName: string; defaultBranch: string; installationId: number };
  /** Deployed SHA; null → default-branch HEAD. */
  targetSha: string | null;
  previousFailure: string | null;
}

export interface AttemptMetrics {
  fixCostUsd: number;
  verifyCostUsd: number;
  fixDurationMs: number;
  verifyDurationMs: number;
}

/** What the agent produced, kept as fix outputs for the needs_human suggestion (docs/07). */
export interface AttemptOutputs {
  report: FixReport | null;
  patch: string | null;
  /** How far the patch got: produced → validated → verified. */
  stage: "produced" | "validated" | "verified" | null;
}

export type AttemptOutcome = (
  | {
      ok: true;
      sha: string;
      project: ProjectInfo;
      patch: string;
      files: FileDiff[];
      testFiles: string[];
      report: FixReport;
      verdict: VerifyResult;
    }
  | { ok: false; reason: FailureReason; detail: string; check?: string; patch?: string | null }
) & { metrics: AttemptMetrics; outputs: AttemptOutputs };

/**
 * One fix attempt, steps 2–9 of docs/07 §Pipeline: target SHA → bundle → read-only token →
 * fixer session → report + patch validation → verifier session → verdict. Domain events for
 * the fix_attempt stream are passed to `emit`; opening the PR is left to the caller. Used by
 * the `fix.start` job and by the eval harness (`tests/fix-eval`), so both run the same code.
 */
export async function runFixAttempt(
  fix: FixDeps,
  a: AttemptInput,
  emit: (events: NewDomainEvent[]) => Promise<unknown>,
): Promise<AttemptOutcome> {
  const metrics: AttemptMetrics = {
    fixCostUsd: 0,
    verifyCostUsd: 0,
    fixDurationMs: 0,
    verifyDurationMs: 0,
  };
  const outputs: AttemptOutputs = { report: null, patch: null, stage: null };
  const failed = (
    reason: FailureReason,
    detail: string,
    extra: { check?: string; patch?: string | null } = {},
  ) => ({ ok: false as const, reason, detail, ...extra, metrics, outputs });
  const { incident, repo } = a;
  const sha =
    a.targetSha ??
    (await fix.github.branchHead(repo.installationId, repo.fullName, repo.defaultBranch));
  const read = (path: string) => fix.github.getFile(repo.installationId, repo.fullName, path, sha);
  const [pkg, pnpmLock, yarnLock] = await Promise.all([
    read("package.json"),
    read("pnpm-lock.yaml"),
    read("yarn.lock"),
  ]);
  const project = detectProject(pkg, { pnpm: pnpmLock !== null, yarn: yarnLock !== null });
  if (!project) return failed("cannot_fix", "could not detect the repository's test command");

  const repoName = repo.fullName.split("/")[1] as string;
  const mountPath = `/workspace/${repoName.replace(/[^A-Za-z0-9._-]/g, "-")}`;
  const token = await fix.github.mintToken(repo.installationId, {
    repositories: [repoName],
    permissions: { contents: "read" },
  });
  const mount = { fullName: repo.fullName, sha, readToken: token.token, mountPath };
  const sampleInput = (a.sample?.input ?? {}) as { source?: string; path?: string };

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), fix.sessionTimeoutMs);
  const fixStart = Date.now();
  const run = await fix.runner
    .runFix(
      {
        incidentId: incident.id,
        attemptNo: a.attemptNo,
        repo: mount,
        files: {
          incidentJson: buildIncidentJson(incident, a.sample, { sha, project }),
          playbookMd: PLAYBOOKS[incident.detector as DetectorId],
        },
        outcome: {
          description: buildOutcomeDescription(
            incident,
            { source: sampleInput.source ?? null, path: sampleInput.path ?? null },
            mountPath,
            a.previousFailure,
          ),
          rubric: FIX_RUBRIC,
          maxIterations: 3,
        },
      },
      { budgetUsd: fix.config.FIX_BUDGET_USD, signal: ac.signal },
    )
    .finally(() => clearTimeout(timer));
  metrics.fixDurationMs = Date.now() - fixStart;
  metrics.fixCostUsd = run.listCostUsd;
  await emit([
    {
      type: "FixSessionCreated",
      payload: { sessionId: run.sessionId, agentVersion: run.agentVersion },
    },
    { type: "FixCostRecorded", payload: { listCostUsd: run.listCostUsd } },
  ]);
  if (run.status === "budget_exceeded") return failed("budget_exceeded", run.detail);
  if (run.status === "refused") return failed("agent_refused", run.detail);
  if (run.status !== "completed")
    return failed("agent_error", run.detail || `session ${run.status}`);

  const report = FixReport.safeParse(run.report ? clampReportProse(safeJson(run.report)) : null);
  outputs.report = report.success ? report.data : null;
  outputs.patch = run.patch && run.patch.length <= 512 * 1024 ? run.patch : null;
  outputs.stage = outputs.patch ? "produced" : null;
  if (report.success && report.data.status === "cannot_fix")
    return failed("cannot_fix", report.data.summary);
  const reject = async (check: string, detail: string) => {
    await emit([{ type: "FixPatchRejected", payload: { check, detail: detail.slice(0, 2000) } }]);
    return failed("patch_rejected", `${check}: ${detail}`, { check, patch: run.patch });
  };
  if (!report.success) return reject("report_schema", "report.json missing or invalid");
  if (!run.patch) return reject("patch_missing", "no fix.patch produced");

  const frames = ((a.sample?.appFrames ?? []) as { file: string }[]).map((f) => f.file);
  const frame = incident.appFrame as { file?: string } | null;
  const valid = await validatePatch(run.patch, {
    callPath: [...(frame?.file ? [frame.file] : []), ...frames],
    testGlob: project.testGlob,
    readOriginal: read,
  });
  if (!valid.ok) return reject(valid.check, valid.detail);
  outputs.stage = "validated";
  await emit([
    {
      type: "FixPatchProduced",
      payload: {
        patchSha256: createHash("sha256").update(run.patch).digest("hex"),
        filesChanged: valid.files.length,
        linesChanged: valid.changedLines,
      },
    },
  ]);

  const verifyStart = Date.now();
  const v = await fix.runner.runVerification(
    {
      incidentId: incident.id,
      attemptNo: a.attemptNo,
      repo: mount,
      patch: run.patch,
      verifySh: buildVerifySh({
        repoMountPath: mountPath,
        sha,
        project,
        testFiles: valid.testFiles,
      }),
    },
    { budgetUsd: fix.config.VERIFY_BUDGET_USD },
  );
  metrics.verifyDurationMs = Date.now() - verifyStart;
  metrics.verifyCostUsd = v.listCostUsd;
  await emit([
    {
      type: "FixSessionCreated",
      payload: { sessionId: v.sessionId, agentVersion: fix.config.VERIFIER_AGENT_VERSION },
    },
    { type: "FixCostRecorded", payload: { listCostUsd: v.listCostUsd } },
  ]);
  if (v.status !== "completed" && Object.keys(v.files).length === 0) {
    return failed(
      v.status === "budget_exceeded" ? "budget_exceeded" : "agent_error",
      `verifier: ${v.detail || v.status}`,
    );
  }
  const verdict = decideVerdict(v.files, project.runner);
  if (verdict.verdict === "fail") {
    await emit([{ type: "FixVerificationFailed", payload: { detail: verdict.reason } }]);
    return failed("verification_failed", verdict.reason, { patch: run.patch });
  }
  outputs.stage = "verified";
  await emit([
    {
      type: "FixVerified",
      payload: {
        before: verdict.beforeCode,
        after: verdict.afterCode,
        baseline: verdict.baselineCode,
      },
    },
  ]);
  return {
    ok: true,
    sha,
    project,
    patch: run.patch,
    files: valid.files,
    testFiles: valid.testFiles,
    report: report.data,
    verdict,
    metrics,
    outputs,
  };
}

const PROSE_LIMITS = {
  summary: 500,
  rootCause: 1000,
  fixDescription: 1000,
  safePattern: 200,
} as const;

/**
 * report.json prose (summary, root cause, description, safe pattern, risks) is display text:
 * over-long values are cut to the schema limits instead of rejecting a working fix for
 * verbosity. Fields the worker acts on (commands, testFile, results, status) stay strict.
 */
export function clampReportProse(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const clamp = (v: unknown, max: number) =>
    typeof v === "string" && v.length > max ? `${v.slice(0, max - 1)}…` : v;
  const r: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const [k, max] of Object.entries(PROSE_LIMITS)) if (k in r) r[k] = clamp(r[k], max);
  if (Array.isArray(r.risks)) r.risks = r.risks.slice(0, 20).map((x) => clamp(x, 500));
  return r;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
