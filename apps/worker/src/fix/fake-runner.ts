import type {
  FixJobInput,
  FixRunner,
  FixRunResult,
  VerifyJobInput,
  VerifyRunResult,
} from "./runner.js";

/** Scripted FixRunner for pipeline tests (docs/11 §Mocks): returns canned results in order. */
export class FakeFixRunner implements FixRunner {
  readonly fixCalls: { input: FixJobInput; budgetUsd: number }[] = [];
  readonly verifyCalls: { input: VerifyJobInput; budgetUsd: number }[] = [];
  readonly deleted: string[] = [];

  constructor(
    private readonly fixResults: (Partial<FixRunResult> | Error)[] = [],
    private readonly verifyResults: (Partial<VerifyRunResult> | Error)[] = [],
  ) {}

  async runFix(input: FixJobInput, opts: { budgetUsd: number }): Promise<FixRunResult> {
    this.fixCalls.push({ input, budgetUsd: opts.budgetUsd });
    const r = this.fixResults.shift() ?? {};
    if (r instanceof Error) throw r;
    return {
      sessionId: `sesn_fake_fix_${this.fixCalls.length}`,
      agentVersion: 1,
      status: "completed",
      outcomeResult: "satisfied",
      patch: null,
      report: null,
      listCostUsd: 1.5,
      detail: "",
      ...r,
    };
  }

  async runVerification(
    input: VerifyJobInput,
    opts: { budgetUsd: number },
  ): Promise<VerifyRunResult> {
    this.verifyCalls.push({ input, budgetUsd: opts.budgetUsd });
    const r = this.verifyResults.shift() ?? {};
    if (r instanceof Error) throw r;
    return {
      sessionId: `sesn_fake_verify_${this.verifyCalls.length}`,
      status: "completed",
      files: {},
      listCostUsd: 0.3,
      detail: "",
      ...r,
    };
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.deleted.push(sessionId);
  }
}
