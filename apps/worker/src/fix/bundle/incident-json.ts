import type { DetectionRow, IncidentRow } from "@patchborn/db";
import { redactOperationSnippet } from "@patchborn/shared";
import type { ProjectInfo } from "./project.js";
import { wrapUntrusted } from "./untrusted.js";

type Frame = { file: string; line: number; column?: number; function: string | null };

/**
 * incident.json for the fixer (docs/07 step 3). The payload is the already-redacted snippet,
 * wrapped as untrusted; the operation snippet is re-redacted and also marked untrusted
 * because it contains the payload.
 */
export function buildIncidentJson(
  inc: IncidentRow,
  sample: DetectionRow | null,
  repo: { sha: string; project: ProjectInfo },
): string {
  const input = (sample?.input ?? {}) as { source?: string; path?: string; snippet?: string };
  const frames = ((sample?.appFrames ?? []) as Frame[])
    .slice(0, 10)
    .map((f) => ({ file: f.file, line: f.line, function: f.function }));
  const appFrame = (inc.appFrame ?? frames[0] ?? null) as Frame | null;
  const doc = {
    detector: inc.detector,
    route: inc.route,
    sink: inc.sink,
    appFrame: appFrame
      ? { file: appFrame.file, line: appFrame.line, function: appFrame.function }
      : null,
    appFrames: frames,
    input: { source: input.source ?? null, path: input.path ?? null },
    attackerPayload: wrapUntrusted(input.snippet ?? ""),
    operationSnippet: wrapUntrusted(redactOperationSnippet(sample?.operationSnippet ?? "")),
    attacksSeen: inc.detectionCount,
    repo: {
      sha: repo.sha,
      packageManager: repo.project.packageManager,
      testCommand: repo.project.testCmd,
      testRunner: repo.project.runner,
    },
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}
