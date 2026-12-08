import { BRAND } from "@patchborn/shared";

/** Subset of a local-only detection line (the full DetectionEvent plus a marker key). */
export interface DetectionLine {
  decision?: string;
  detector?: string;
  sink?: string;
  route?: { method: string; template: string | null; path: string };
  input?: { source: string; path: string; snippet: string };
  appFrame?: { file: string; line: number; column: number; function: string | null } | null;
}

const KEY = BRAND.name.toLowerCase();

/** Parses the SDK's local-only JSON detection lines from process output. */
export function detectionLines(output: string): DetectionLine[] {
  const out: DetectionLine[] = [];
  for (const line of output.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      if (obj[KEY] === "detected" || obj[KEY] === "blocked") out.push(obj as DetectionLine);
    } catch {
      // not JSON
    }
  }
  return out;
}
