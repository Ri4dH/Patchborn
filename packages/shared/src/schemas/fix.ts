import { z } from "zod";

const ExitCode = z.int();
const TestNames = z.array(z.string().max(500)).max(1000);

/** report.json written by the fixer agent (docs/10 §Fix agent outputs). */
export const FixReport = z.object({
  status: z.enum(["fixed", "cannot_fix"]),
  summary: z.string().max(500),
  rootCause: z.string().max(1000),
  fixDescription: z.string().max(1000),
  safePattern: z.string().max(200),
  testFile: z.string().max(500).nullable(),
  commands: z.object({
    install: z.string().max(500),
    test: z.string().max(500),
    singleTest: z.string().max(500),
  }),
  results: z.object({
    baseline: z.object({ exitCode: ExitCode, failingTests: TestNames }),
    before: z.object({ exitCode: ExitCode }),
    after: z.object({ exitCode: ExitCode, failingTests: TestNames }),
  }),
  risks: z.array(z.string().max(500)).max(20),
});
export type FixReport = z.infer<typeof FixReport>;

/** Worker-derived verification result from the verifier session outputs. */
export const VerifyResult = z.object({
  installOk: z.boolean(),
  baselineCode: ExitCode,
  beforeCode: ExitCode,
  afterCode: ExitCode,
  baselineFailing: TestNames,
  afterFailing: TestNames,
  verdict: z.enum(["pass", "fail"]),
  reason: z.string().max(1000),
});
export type VerifyResult = z.infer<typeof VerifyResult>;
