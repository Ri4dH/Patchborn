/**
 * The only boundary between the fix pipeline and whatever runs the agent (docs/07):
 * Managed Agents today; a self-hosted runner later (M7) without touching the pipeline.
 */

export interface RepoMount {
  /** `owner/repo` */
  fullName: string;
  /** Commit the fix is made against (the deployed SHA). */
  sha: string;
  /** Short-lived installation token, `contents: read`, this repository only. */
  readToken: string;
  /** Where the repository is cloned in the sandbox. */
  mountPath: string;
}

export interface FixJobInput {
  incidentId: string;
  attemptNo: number;
  repo: RepoMount;
  files: { incidentJson: string; playbookMd: string };
  outcome: { description: string; rubric: string; maxIterations: number };
}

export interface VerifyJobInput {
  incidentId: string;
  attemptNo: number;
  repo: RepoMount;
  patch: string;
  verifySh: string;
}

/** How a session ended, from the runner's point of view. */
export type RunStatus = "completed" | "budget_exceeded" | "refused" | "error" | "interrupted";

export interface FixRunResult {
  sessionId: string;
  agentVersion: number;
  status: RunStatus;
  /** Grader result of the last outcome evaluation, if any. */
  outcomeResult: string | null;
  /** Contents of /mnt/session/outputs/fix.patch and report.json, when produced. */
  patch: string | null;
  report: string | null;
  listCostUsd: number;
  detail: string;
}

export interface VerifyRunResult {
  sessionId: string;
  status: RunStatus;
  /** Output files by name (install.log, baseline.code, before.log, …). */
  files: Record<string, string>;
  listCostUsd: number;
  detail: string;
}

export interface FixRunner {
  runFix(
    input: FixJobInput,
    opts: { budgetUsd: number; signal: AbortSignal },
  ): Promise<FixRunResult>;
  runVerification(input: VerifyJobInput, opts: { budgetUsd: number }): Promise<VerifyRunResult>;
  /** Deletes a session and its uploaded/output files (retention, docs/09: ≤ 7 days). */
  deleteSession(sessionId: string): Promise<void>;
}
