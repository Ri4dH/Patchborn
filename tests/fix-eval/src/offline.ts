import { FakeGitHubApp } from "@patchborn/github";
import type { FixReport } from "@patchborn/shared/schemas";
import {
  type FixAgentConfig,
  type FixDeps,
  type FixRunner,
  type FixRunResult,
  unlimitedQuota,
  type VerifyRunResult,
} from "@patchborn/worker";
import type { EvalCase } from "./cases.ts";
import { gitDiff } from "./git.ts";
import type { EvalTarget } from "./harness.ts";

/** Offline stand-ins: case repos served by a fake GitHub, agent answers scripted per case. */
export const OFFLINE_SHA = "e7a1000";

export function offlineTarget(cases: EvalCase[]): EvalTarget {
  const github = new FakeGitHubApp();
  for (const c of cases) {
    github.heads.set(`eval/${c.meta.id}#main`, OFFLINE_SHA);
    for (const [p, content] of Object.entries(c.repo))
      github.files.set(`eval/${c.meta.id}@${OFFLINE_SHA}:${p}`, content);
  }
  return { github, installationId: 1, owner: "eval" };
}

/** The case's reference fix as a git patch. */
export function referencePatch(c: EvalCase): string {
  return gitDiff(c.repo, c.fix);
}

export function reportFor(c: EvalCase, testFile: string | null): string {
  const report: FixReport = {
    status: "fixed",
    summary: `Fixed ${c.meta.detector} in ${c.meta.appFrame.function}.`,
    rootCause: "User input reached a dangerous call without validation.",
    fixDescription: "Applied the playbook's safe pattern.",
    safePattern: "Playbook pattern",
    testFile,
    commands: { install: "npm ci", test: "npm test", singleTest: "npx --no-install vitest run x" },
    results: {
      baseline: { exitCode: 0, failingTests: [] },
      before: { exitCode: 1 },
      after: { exitCode: 0, failingTests: [] },
    },
    risks: [],
  };
  return JSON.stringify(report);
}

/** verify.sh result files for a passing verification. */
export const PASSING_VERIFY: Record<string, string> = {
  "setup.code": "0",
  "install.code": "0",
  "install.log": "",
  "baseline.code": "0",
  "baseline.log": "ok",
  "apply-test.code": "0",
  "before.code": "1",
  "before.log": "FAIL",
  "apply.code": "0",
  "after-single.code": "0",
  "after.code": "0",
  "after.log": "ok",
};

/**
 * FixRunner that answers each case with `patchFor(case)`; verification always "passes", so
 * the harness's true-fix grading is what tells real fixes from bogus ones.
 */
export class ScriptedRunner implements FixRunner {
  readonly calls: string[] = [];
  private readonly cases: Map<string, EvalCase>;
  private readonly patchFor: (c: EvalCase) => string | null;

  constructor(cases: Map<string, EvalCase>, patchFor: (c: EvalCase) => string | null) {
    this.cases = cases;
    this.patchFor = patchFor;
  }

  private caseOf(fullName: string): EvalCase {
    const c = this.cases.get(fullName.split("/")[1] ?? "");
    if (!c) throw new Error(`unknown case ${fullName}`);
    return c;
  }

  async runFix(input: Parameters<FixRunner["runFix"]>[0]): Promise<FixRunResult> {
    const c = this.caseOf(input.repo.fullName);
    this.calls.push(c.meta.id);
    const patch = this.patchFor(c);
    const testFile = Object.keys(c.fix).find((p) => p.startsWith("test/")) ?? null;
    return {
      sessionId: `sesn_offline_${c.meta.id}`,
      agentVersion: 0,
      status: "completed",
      outcomeResult: "satisfied",
      patch,
      report: reportFor(c, testFile),
      listCostUsd: 0,
      detail: "",
    };
  }

  async runVerification(): Promise<VerifyRunResult> {
    return {
      sessionId: "sesn_offline_verify",
      status: "completed",
      files: PASSING_VERIFY,
      listCostUsd: 0,
      detail: "",
    };
  }

  async deleteSession(): Promise<void> {}
}

const OFFLINE_CONFIG: FixAgentConfig = {
  FIXER_AGENT_ID: "agent_offline_fixer",
  FIXER_AGENT_VERSION: 1,
  VERIFIER_AGENT_ID: "agent_offline_verifier",
  VERIFIER_AGENT_VERSION: 1,
  FIX_ENVIRONMENT_ID: "env_offline",
  FIX_BUDGET_USD: 4,
  VERIFY_BUDGET_USD: 1,
};

export function offlineDeps(
  cases: EvalCase[],
  target: EvalTarget,
  patchFor: (c: EvalCase) => string | null,
): FixDeps & { runner: ScriptedRunner } {
  const runner = new ScriptedRunner(new Map(cases.map((c) => [c.meta.id, c])), patchFor);
  return {
    runner,
    github: target.github,
    config: OFFLINE_CONFIG,
    quota: unlimitedQuota,
    sessionTimeoutMs: 60_000,
  };
}
