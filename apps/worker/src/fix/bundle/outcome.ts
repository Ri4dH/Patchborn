import type { IncidentRow } from "@patchborn/db";

type Frame = { file: string; line: number; function: string | null };

/** Outcome description (docs/07 §Step 5); a retry carries the previous rejection reason. */
export function buildOutcomeDescription(
  inc: IncidentRow,
  input: { source: string | null; path: string | null },
  mountPath: string,
  previousFailure: string | null,
): string {
  const f = inc.appFrame as Frame | null;
  const where = f
    ? `\`${f.file}:${f.line}\` (${f.function ?? "anonymous function"})`
    : "the code that handles this route";
  const via = input.source ? `\`${input.source}.${input.path ?? ""}\`` : "user input";
  const lines = [
    `A real ${inc.detector} attack reached ${where} via ${via} on route \`${inc.route ?? "unknown"}\`.`,
    `Fix the vulnerability in the repository at \`${mountPath}\` and add a regression test that replays the attack.`,
    "Details: `/mnt/session/uploads/incident.json`. Playbook: `/mnt/session/uploads/playbook.md`.",
    "Write the result as a unified diff to `/mnt/session/outputs/fix.patch` and a report to `/mnt/session/outputs/report.json`.",
  ];
  if (previousFailure)
    lines.push(`Previous attempt was rejected because: ${previousFailure.slice(0, 1000)}`);
  return lines.join("\n");
}

/** Starter rubric (docs/07 §Step 5) — tune with eval results. */
export const FIX_RUBRIC = `# Fix rubric (each criterion is graded independently)
1. \`/mnt/session/outputs/fix.patch\` exists, is a valid unified diff against the checked-out commit, and applies cleanly with \`git apply --check\`.
2. The patch adds or modifies exactly one test file that replays the attack payload from \`incident.json\` against the vulnerable code path (HTTP-level, or by calling the vulnerable function directly).
3. With only the test applied (fix reverted) the new test fails; with the full patch applied it passes. Both runs and their exit codes are recorded in \`report.json\`.
4. The project's existing test command passes with the patch applied, or fails only on tests that also failed before the patch (baseline recorded in \`report.json\`).
5. The fix follows the playbook's safe pattern (parameterized query, identifier allowlist, \`execFile\` with an argument array, path containment check, URL allowlist) — not input blacklisting or hand-written escaping.
6. The diff is minimal: only files on the call path plus the test file; no unrelated refactors, formatting changes or renamed symbols.
7. No new runtime dependencies; dev dependencies only \`@patchborn/testing\` if used; no changes to CI config, lockfiles (except for that dev dependency), \`.github/\` or build config.
8. No tests are skipped, deleted or weakened; no Patchborn suppression is added.
9. \`report.json\` has status, summary, rootCause, fixDescription, safePattern, testFile, commands, results (baseline, before, after) and risks.
`;
