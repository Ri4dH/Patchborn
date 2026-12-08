import { VerifyResult } from "@patchborn/shared/schemas";
import type { TestRunner } from "./bundle/project.js";

/** Failing test names from a runner's default console output (best effort, docs/07). */
export function failingTests(runner: TestRunner, log: string): string[] | null {
  const lines = log.split("\n");
  const pick = (re: RegExp) => [
    ...new Set(lines.map((l) => re.exec(l)?.[1]?.trim()).filter((x): x is string => !!x)),
  ];
  switch (runner) {
    case "vitest":
      return pick(/^\s*FAIL\s+(.+?)(?:\s+\[.*\])?$/);
    case "jest":
      return pick(/^\s*●\s+(.+?)\s*$/);
    case "mocha":
      return pick(/^\s+\d+\)\s+(.+?)\s*:?\s*$/);
    case "node-test": {
      const tap = pick(/^\s*not ok \d+ - (.+)$/);
      return tap.length > 0 ? tap : pick(/^\s*✖\s+(.+?)(?:\s+\([\d.]+m?s\))?$/);
    }
  }
}

function code(files: Record<string, string>, name: string): number | null {
  const raw = files[`${name}.code`];
  if (raw === undefined) return null;
  const n = Number(raw.trim());
  return Number.isInteger(n) ? n : null;
}

const MAX_CODE = 255;
const clamp = (n: number | null) => (n === null ? -1 : Math.min(MAX_CODE, Math.max(-1, n)));

/**
 * The worker's verdict from the verifier's output files (docs/07 §Verification): the replay
 * test must fail without the fix and pass with it, and the full suite must pass or fail
 * only where the baseline already failed. Missing files or logs count as failure.
 */
export function decideVerdict(files: Record<string, string>, runner: TestRunner): VerifyResult {
  const c = {
    setup: code(files, "setup"),
    install: code(files, "install"),
    baseline: code(files, "baseline"),
    applyTest: code(files, "apply-test"),
    before: code(files, "before"),
    apply: code(files, "apply"),
    afterSingle: code(files, "after-single"),
    after: code(files, "after"),
  };
  const baselineFailing =
    c.baseline !== 0 ? (failingTests(runner, files["baseline.log"] ?? "") ?? []) : [];
  const afterFailing = c.after !== 0 ? (failingTests(runner, files["after.log"] ?? "") ?? []) : [];
  const result = (verdict: "pass" | "fail", reason: string): VerifyResult =>
    VerifyResult.parse({
      installOk: c.install === 0,
      baselineCode: clamp(c.baseline),
      beforeCode: clamp(c.before),
      afterCode: clamp(c.after),
      baselineFailing: baselineFailing.slice(0, 200),
      afterFailing: afterFailing.slice(0, 200),
      verdict,
      reason,
    });

  if (Object.values(c).some((v) => v === null))
    return result("fail", "verification did not complete (missing result files)");
  // codes are cross-checked against logs: a code without the log it came from is not trusted
  for (const log of ["install", "baseline", "before", "after"]) {
    if (
      !(log === "install"
        ? files["install.log"] !== undefined
        : (files[`${log}.log`] ?? "").trim().length > 0)
    ) {
      return result("fail", `missing ${log}.log`);
    }
  }
  if (c.setup !== 0) return result("fail", "could not check out the target commit");
  if (c.install !== 0) return result("fail", "dependency install failed");
  if (c.applyTest !== 0) return result("fail", "the test part of the patch does not apply");
  if (c.before === 0)
    return result(
      "fail",
      "the replay test passes without the fix (it does not reproduce the attack)",
    );
  if (c.apply !== 0) return result("fail", "the patch does not apply to the target commit");
  if (c.afterSingle !== 0) return result("fail", "the replay test still fails with the fix");
  if (c.after === 0)
    return result("pass", "replay test fails before and passes after; test suite passes");
  if (
    c.baseline !== 0 &&
    afterFailing.length > 0 &&
    afterFailing.every((t) => baselineFailing.includes(t))
  ) {
    return result(
      "pass",
      "replay test fails before and passes after; only tests that already failed still fail",
    );
  }
  return result(
    "fail",
    afterFailing.length > 0
      ? `the fix breaks tests: ${afterFailing.slice(0, 5).join(", ")}`
      : "the test suite fails with the fix",
  );
}
