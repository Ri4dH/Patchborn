import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CompareResult, GitHubApp, InstalledRepo } from "@patchborn/github";
import type { FixReport } from "@patchborn/shared/schemas";
import type { FixAgentConfig } from "./config.js";
import { type FixDeps, unlimitedQuota } from "./context.js";
import type { FixJobInput, FixRunner, FixRunResult, VerifyRunResult } from "./runner.js";

/**
 * Demo mode (ADR-0033): the fix pipeline runs for real (bundle, patch validation against the
 * real files, verdict, PR record) but the agent is replaced by fixes recorded for the
 * example app, and GitHub by a local copy of its source. Every recorded fix says so.
 */
export const DEMO_PR_SCHEME = "demo://recorded-fix/";
export const RECORDED_LABEL = "[Recorded demo fix]";
const DEMO_SHA = "de10000000000000000000000000000000000000";

/** A read-only "repository" served from a directory (the example app's source). */
export class DemoGitHubApp implements GitHubApp {
  readonly pulls: { head: string; title: string; body: string }[] = [];
  constructor(
    private readonly repoDir: string,
    private readonly fullName: string,
  ) {}

  async installationRepositories(): Promise<InstalledRepo[]> {
    return [{ fullName: this.fullName, defaultBranch: "main", private: true }];
  }
  async userCanAccessInstallation(): Promise<boolean> {
    return true;
  }
  async mintToken(): Promise<{ token: string; expiresAt: string }> {
    return { token: "demo-read-only", expiresAt: new Date(Date.now() + 3600_000).toISOString() };
  }
  async branchHead(): Promise<string> {
    return DEMO_SHA;
  }
  async getFile(_i: number, _repo: string, path: string): Promise<string | null> {
    const rel = normalize(path);
    if (isAbsolute(rel) || rel.startsWith(`..${sep}`) || rel === "..") return null;
    const abs = join(this.repoDir, rel);
    return existsSync(abs) ? readFileSync(abs, "utf8") : null;
  }
  async compare(): Promise<CompareResult> {
    return { status: "identical", aheadBy: 0, behindBy: 0 };
  }
  async createBranchCommit(): Promise<{ commitSha: string }> {
    return { commitSha: "de1c0de000000000000000000000000000000000" };
  }
  async openPullRequest(
    _i: number,
    _repo: string,
    args: { head: string; title: string; body: string },
  ): Promise<{ number: number; url: string }> {
    this.pulls.push(args);
    const n = this.pulls.length;
    return { number: n, url: `${DEMO_PR_SCHEME}${n}` };
  }
}

interface RecordedFix {
  appFrameFile: string;
  detector: string;
  testFile: string;
  report: Pick<FixReport, "summary" | "rootCause" | "fixDescription" | "safePattern">;
}

/** Recorded verify.sh results of a passing verification (replay fails before, passes after). */
const RECORDED_VERIFY: Record<string, string> = {
  "setup.code": "0",
  "install.code": "0",
  "install.log": "recorded",
  "baseline.code": "0",
  "baseline.log": "recorded: test suite passes before the patch",
  "apply-test.code": "0",
  "before.code": "1",
  "before.log": "recorded: the replay test fails without the fix",
  "apply.code": "0",
  "after-single.code": "0",
  "after.code": "0",
  "after.log": "recorded: test suite passes with the fix",
};

/** FixRunner that answers with the fix recorded for the incident's code location. */
export class DemoFixRunner implements FixRunner {
  private readonly index: Record<string, RecordedFix>;
  constructor(private readonly fixesDir: string) {
    this.index = JSON.parse(readFileSync(join(fixesDir, "index.json"), "utf8")) as Record<
      string,
      RecordedFix
    >;
  }

  async runFix(input: FixJobInput): Promise<FixRunResult> {
    const inc = JSON.parse(input.files.incidentJson) as {
      appFrame?: { file?: string } | null;
      detector?: string;
    };
    const entry = Object.entries(this.index).find(
      ([, f]) => f.appFrameFile === inc.appFrame?.file && f.detector === inc.detector,
    );
    const base = {
      sessionId: `demo_fix_${input.incidentId}_${input.attemptNo}`,
      agentVersion: 0,
      status: "completed" as const,
      outcomeResult: "satisfied",
      listCostUsd: 0,
      detail: "",
    };
    const report = (
      status: "fixed" | "cannot_fix",
      r: RecordedFix["report"],
      testFile: string | null,
    ): string =>
      JSON.stringify({
        status,
        summary: `${RECORDED_LABEL} ${r.summary}`.slice(0, 500),
        rootCause: r.rootCause,
        fixDescription: r.fixDescription,
        safePattern: r.safePattern,
        testFile,
        commands: {
          install: "pnpm install",
          test: "pnpm test",
          singleTest: `pnpm exec vitest run ${testFile ?? ""}`.trim(),
        },
        results: {
          baseline: { exitCode: 0, failingTests: [] },
          before: { exitCode: 1 },
          after: { exitCode: 0, failingTests: [] },
        },
        risks: [
          "This fix was recorded for the demo; no AI agent ran. Set up the fix agent (docs/self-hosting.md) for real fixes.",
        ],
      } satisfies FixReport);
    if (!entry) {
      return {
        ...base,
        patch: null,
        report: report(
          "cannot_fix",
          {
            summary: "No recorded fix for this code location.",
            rootCause: "Demo mode only has fixes recorded for the example app's routes.",
            fixDescription: "Run the real fix agent.",
            safePattern: "-",
          },
          null,
        ),
      };
    }
    const [id, fix] = entry;
    return {
      ...base,
      patch: readFileSync(join(this.fixesDir, `${id}.patch`), "utf8"),
      report: report("fixed", fix.report, fix.testFile),
    };
  }

  async runVerification(input: {
    incidentId: string;
    attemptNo: number;
  }): Promise<VerifyRunResult> {
    return {
      sessionId: `demo_verify_${input.incidentId}_${input.attemptNo}`,
      status: "completed",
      files: RECORDED_VERIFY,
      listCostUsd: 0,
      detail: "",
    };
  }

  async deleteSession(): Promise<void> {}
}

const DEMO_CONFIG: FixAgentConfig = {
  FIXER_AGENT_ID: "demo",
  FIXER_AGENT_VERSION: 0,
  VERIFIER_AGENT_ID: "demo",
  VERIFIER_AGENT_VERSION: 0,
  FIX_ENVIRONMENT_ID: "demo",
  FIX_BUDGET_USD: 0,
  VERIFY_BUDGET_USD: 0,
};

/** Fix pipeline collaborators for demo mode. */
export function demoFixDeps(
  repoDir: string,
  repoFullName: string,
  fixesDir = fileURLToPath(new URL("../demo/fixes/", import.meta.url)),
): FixDeps {
  return {
    runner: new DemoFixRunner(fixesDir),
    github: new DemoGitHubApp(repoDir, repoFullName),
    config: DEMO_CONFIG,
    quota: unlimitedQuota,
    sessionTimeoutMs: 60_000,
  };
}
