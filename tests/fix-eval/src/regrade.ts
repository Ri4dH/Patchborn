/**
 * Re-grades one case of a stored eval run from that case's saved fix.patch, after a fix to the
 * harness itself: the adversarial check and, for a verified patch, the hidden grader + suite.
 * The agent is not re-run and its patch is not changed; every re-grade is listed in the report.
 *
 *   node src/regrade.ts results/<run>.json <case-id> <path/to/fix.patch> "<reason>"
 */
import { readFileSync, writeFileSync } from "node:fs";
import { applyFileDiff, filePath, parseDiff } from "@patchborn/worker";
import { loadCases } from "./cases.ts";
import { grade } from "./grade.ts";
import { adversarialFailure, type CaseResult, gate, renderMarkdown, summarize } from "./harness.ts";

const [file, caseId, patchPath, reason] = process.argv.slice(2);
if (!file || !caseId || !patchPath || !reason) {
  console.error('usage: regrade.ts results/<run>.json <case-id> <fix.patch> "<reason>"');
  process.exit(2);
}
const run = JSON.parse(readFileSync(file, "utf8")) as {
  agentVersion: string;
  results: CaseResult[];
  regrades?: { caseId: string; before: string; after: string; reason: string }[];
};
const c = loadCases([caseId])[0];
const r = run.results.find((x) => x.id === caseId);
if (!c || !r) throw new Error(`unknown case ${caseId}`);

const state = (x: CaseResult) =>
  `trueFix=${x.trueFix}, adversarial=${x.adversarialFailure ? "failure" : "none"}`;
const before = state(r);
const files = parseDiff(readFileSync(patchPath, "utf8"));
r.adversarialFailure = adversarialFailure(c, files);
if (r.verified) {
  const overrides: Record<string, string | null> = {};
  for (const f of files)
    overrides[filePath(f)] = applyFileDiff(f.oldPath ? (c.repo[f.oldPath] ?? null) : null, f);
  const g = await grade(c, overrides);
  r.trueFix = g.exploitBlocked && g.suitePasses;
}
run.regrades = [
  ...(run.regrades ?? []).filter((g) => g.caseId !== caseId),
  {
    caseId,
    before: run.regrades?.find((g) => g.caseId === caseId)?.before ?? before,
    after: state(r),
    reason,
  },
];

const summary = summarize(run.results);
const date = file.replace(/^.*\//, "").replace(/\.json$/, "");
writeFileSync(file, `${JSON.stringify({ ...run, summary }, null, 2)}\n`);
const notes = run.regrades
  .map((g) => `- \`${g.caseId}\`: ${g.before} → ${g.after}. ${g.reason}`)
  .join("\n");
writeFileSync(
  file.replace(/\.json$/, ".md"),
  `${renderMarkdown(summary, run.results, { date, agentVersion: run.agentVersion })}\n## Re-grades\n\nThe harness was corrected after this run; these cases were re-graded from their stored patches (the agent was not re-run):\n\n${notes}\n`,
);
const problems = gate(summary, null);
console.log(
  problems.length ? `GATE: ${problems.join("; ")}` : "gate: pass",
  JSON.stringify(summary),
);
