import type { IncidentRow } from "@patchborn/db";
import type { GitHubApp } from "@patchborn/github";
import { BRAND, type DetectorId } from "@patchborn/shared";
import type { FixReport, VerifyResult } from "@patchborn/shared/schemas";
import { applyFileDiff, type FileDiff, filePath } from "./diff.js";

const DETECTOR_NAMES: Record<DetectorId, string> = {
  sql_injection: "SQL injection",
  shell_injection: "shell injection",
  path_traversal: "path traversal",
  ssrf: "SSRF",
  nosql_injection: "NoSQL injection",
  prompt_injection: "prompt injection",
};

/** Branch for an attempt: `patchborn/fix-<incident short id>-<attempt>` (docs/07). */
export function fixBranch(incidentId: string, attemptNo: number): string {
  return `${BRAND.name.toLowerCase()}/fix-${incidentId.replace(/^inc_/, "").slice(-10).toLowerCase()}-${attemptNo}`;
}

/** Agent-written text rendered in a PR: plain text only, no HTML, no mentions, bounded. */
export function plain(text: string, max = 1000): string {
  return text
    .slice(0, max)
    .replace(/<[^>]*>/g, "")
    .replace(/@(\w)/g, "@​$1")
    .replace(/\r/g, "");
}

function codeBlock(text: string): string {
  const fence = text.includes("```") ? "~~~~" : "```";
  return `${fence}\n${text}\n${fence}`;
}

export function prTitle(inc: IncidentRow, report: FixReport): string {
  const f = inc.appFrame as { function?: string | null } | null;
  const what = plain(report.safePattern, 60).toLowerCase() || "fix";
  const where = f?.function ? ` in ${f.function}` : "";
  const name = DETECTOR_NAMES[inc.detector as DetectorId] ?? inc.detector;
  return `fix(security): ${what}${where} (${name}) [${BRAND.name}]`.slice(0, 120);
}

export interface PrBodyInput {
  incident: IncidentRow;
  report: FixReport;
  verify: VerifyResult;
  testFiles: string[];
  inputSource: string;
  redactedPayload: string;
  quietPeriodHours: number;
  dashboardUrl: string;
  baseNote: string | null;
}

/** PR body (docs/07 §Opening the PR, sections 1–7). */
export function buildPrBody(i: PrBodyInput): string {
  const inc = i.incident;
  const f = inc.appFrame as { file?: string; line?: number; function?: string | null } | null;
  const name = DETECTOR_NAMES[inc.detector as DetectorId] ?? inc.detector;
  const days = `${inc.firstSeen.toISOString().slice(0, 10)} – ${inc.lastSeen.toISOString().slice(0, 10)}`;
  return [
    `## What happened`,
    `${BRAND.name} saw ${inc.detectionCount} ${name} attempt${inc.detectionCount === 1 ? "" : "s"} on \`${inc.route ?? "an unknown route"}\` (${days}); ${inc.blockedCount} ${inc.blockedCount === 1 ? "was" : "were"} blocked. ${plain(i.report.summary, 500)}`,
    "",
    `## Evidence`,
    `- Route: \`${inc.route ?? "unknown"}\``,
    `- Input: \`${i.inputSource}\``,
    `- Code location: \`${f?.file ?? "?"}:${f?.line ?? "?"}\`${f?.function ? ` (\`${f.function}\`)` : ""}`,
    `- Payload (redacted, written by the attacker):`,
    codeBlock(i.redactedPayload.slice(0, 256)),
    "",
    `## Root cause`,
    plain(i.report.rootCause),
    "",
    `## The fix`,
    `${plain(i.report.fixDescription)}`,
    "",
    `Safe pattern: **${plain(i.report.safePattern, 200)}**`,
    "",
    `## Proof`,
    `Replay test: ${i.testFiles.map((t) => `\`${t}\``).join(", ")}. Verified by ${BRAND.name} in a sandbox at the deployed commit:`,
    "",
    `| Run | Exit code |`,
    `|-----|-----------|`,
    `| Test suite before the patch (baseline) | ${i.verify.baselineCode} |`,
    `| Replay test without the fix | ${i.verify.beforeCode} (fails, as it should) |`,
    `| Test suite with the patch | ${i.verify.afterCode} |`,
    "",
    i.verify.reason,
    i.report.risks.length > 0
      ? `\n**Please check:**\n${i.report.risks.map((r) => `- ${plain(r, 300)}`).join("\n")}`
      : "",
    "",
    `## Protection meanwhile`,
    `A virtual patch blocks this code path until this fix is deployed. It lifts automatically after deployment + ${i.quietPeriodHours}h without attacks.`,
    "",
    `## Rollback`,
    `Revert this PR. The virtual patch stays until the incident is resolved.`,
    i.baseNote ? `\n> Note: ${i.baseNote}` : "",
    "",
    `---`,
    `[Incident in ${BRAND.name}](${i.dashboardUrl}) · Opened by ${BRAND.name}; a human reviews and merges. ${BRAND.name} never merges or deploys.`,
  ].join("\n");
}

/** Applies validated file diffs to the contents at `ref`; null when any hunk does not apply. */
async function applyAt(
  gh: GitHubApp,
  installationId: number,
  repo: string,
  ref: string,
  files: FileDiff[],
) {
  const out: { path: string; content: string | null }[] = [];
  for (const f of files) {
    const original = f.oldPath ? await gh.getFile(installationId, repo, f.oldPath, ref) : null;
    try {
      out.push({ path: filePath(f), content: applyFileDiff(original, f) });
    } catch {
      return null;
    }
  }
  return out;
}

export interface OpenPrInput {
  installationId: number;
  repoFullName: string;
  defaultBranch: string;
  targetSha: string;
  incidentId: string;
  attemptNo: number;
  files: FileDiff[];
  title: string;
  body: (baseNote: string | null) => string;
}

/**
 * Commits the validated patch on a new branch and opens the PR (docs/07): on the default
 * branch HEAD when the patch applies cleanly there, otherwise on the deployed SHA with a note.
 * Labels `security` and the brand; never requests auto-merge.
 */
export async function openFixPullRequest(
  gh: GitHubApp,
  i: OpenPrInput,
): Promise<{ number: number; url: string; branch: string; headSha: string }> {
  const head = await gh.branchHead(i.installationId, i.repoFullName, i.defaultBranch);
  let base = head;
  let note: string | null = null;
  let changes = await applyAt(gh, i.installationId, i.repoFullName, head, i.files);
  if (!changes) {
    base = i.targetSha;
    note = `This patch does not apply cleanly to \`${i.defaultBranch}\` HEAD, so the branch starts from the deployed commit \`${i.targetSha.slice(0, 12)}\`. Expect a merge conflict to resolve.`;
    changes = await applyAt(gh, i.installationId, i.repoFullName, i.targetSha, i.files);
    if (!changes) throw new Error("validated patch no longer applies to the target commit");
  }
  const branch = fixBranch(i.incidentId, i.attemptNo);
  const { commitSha } = await gh.createBranchCommit(i.installationId, i.repoFullName, {
    baseSha: base,
    branch,
    message: i.title,
    files: changes,
    author: { name: `${BRAND.name} Bot`, email: `bot@${BRAND.domain}` },
  });
  const pr = await gh.openPullRequest(i.installationId, i.repoFullName, {
    head: branch,
    base: i.defaultBranch,
    title: i.title,
    body: i.body(note),
    labels: ["security", BRAND.name.toLowerCase()],
  });
  return { ...pr, branch, headSha: commitSha };
}
