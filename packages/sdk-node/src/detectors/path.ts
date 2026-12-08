import { posix, resolve } from "node:path";
import { redactOperationSnippet } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";
import { type CheckBudget, type DetectionResult, type Detector, overBudget } from "./types.js";

/** File-system paths reaching `fs` (docs/04 §Sinks). `paths` has 1 entry, 2 for copy/rename. */
export interface PathOperation {
  kind: "path";
  paths: readonly string[];
  op: string;
}

/** A single safe file name segment can never escape (docs/05 noise filter). */
const SAFE_SEGMENT = /^[\w.-]+$/;
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;
const SENSITIVE = [
  /^\/etc\/(?:passwd|shadow)$/,
  /^\/proc\/self\/environ$/,
  /(?:^|\/)\.env[^/]*$/,
  /(?:^|\/)\.ssh\//,
  /(?:^|\/)\.aws\//,
  /(?:^|\/)\.git\/config$/,
  /(?:^|\/)id_rsa[^/]*$/,
];

function hasDotDotSegment(value: string): boolean {
  return value.split(/[\\/]/).includes("..");
}

/** The part of a `..`-input that survives `path.join`/`resolve` normalization. */
function normalizedTail(value: string): string {
  const norm = posix.normalize(value.replace(/\\/g, "/"));
  return norm.replace(/^(?:\.\.\/)+/, "").replace(/^\/+/, "");
}

function severity(path: string): "critical" | "high" {
  let full: string;
  try {
    full = resolve(path).replace(/\\/g, "/");
  } catch {
    full = path;
  }
  return SENSITIVE.some((re) => re.test(full)) ? "critical" : "high";
}

type Reason = "PATH_ESCAPE" | "PATH_ABSOLUTE" | "PATH_NUL";

function matchInput(path: string, value: string): { reason: Reason; at: number } | null {
  const at = path.indexOf(value);
  if (at !== -1) {
    if (value.includes("\u0000")) return { reason: "PATH_NUL", at };
    if (hasDotDotSegment(value)) return { reason: "PATH_ESCAPE", at };
    if (ABSOLUTE.test(value) && at === 0) return { reason: "PATH_ABSOLUTE", at };
    return null;
  }
  // `path.join(base, input)` removes the `..` segments: match what is left of the input
  if (value.includes("..") && hasDotDotSegment(value)) {
    const tail = normalizedTail(value);
    if (tail.length === 0 || tail === ".") return null;
    const norm = path.replace(/\\/g, "/");
    const i = norm.indexOf(`/${tail}`);
    if (i !== -1) return { reason: "PATH_ESCAPE", at: i + 1 };
  }
  return null;
}

/**
 * Path traversal detector (docs/05 §Path traversal): input with a `..` segment, a NUL byte,
 * or an absolute path that the operation path starts with.
 */
export const pathDetector: Detector<PathOperation> = {
  id: "path_traversal",
  check(
    op: PathOperation,
    inputs: readonly UserInput[],
    budget?: CheckBudget,
  ): DetectionResult | null {
    for (const input of inputs) {
      const value = input.value;
      if (value.length < 2 || (SAFE_SEGMENT.test(value) && value !== "..")) continue;
      for (const path of op.paths) {
        const m = matchInput(path, value);
        if (m === null) continue;
        if (overBudget(budget)) return null;
        return {
          detector: "path_traversal",
          reason: m.reason,
          severity: severity(path),
          confidence: "high",
          input,
          operationSnippet: redactOperationSnippet(
            path.slice(Math.max(0, m.at - 80), m.at + value.length + 80),
          ),
        };
      }
    }
    return null;
  },
};
