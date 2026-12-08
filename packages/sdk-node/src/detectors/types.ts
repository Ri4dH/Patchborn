import type { Confidence, DetectionReason, DetectorId, Severity } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";

/** Output of a detector (docs/05). Snippets are already redacted. */
export interface DetectionResult {
  detector: DetectorId;
  reason: DetectionReason;
  severity: Severity;
  confidence: Confidence;
  input: UserInput;
  /** Redacted window (±80 chars) around the occurrence, ≤ 160 chars. */
  operationSnippet: string;
}

/**
 * Time budget for one check (docs/09 T9). The clock starts at the first candidate input
 * (so the fast `includes` miss path never reads the clock); `aborted` is set when it ran out.
 */
export interface CheckBudget {
  limitMs: number;
  /** `performance.now()` deadline; 0 until the first candidate input. */
  deadline: number;
  aborted: boolean;
}

/** A fresh budget of `limitMs` milliseconds. */
export function newBudget(limitMs: number): CheckBudget {
  return { limitMs, deadline: 0, aborted: false };
}

/** A pure detector: no I/O, no globals. */
export interface Detector<Op> {
  id: DetectorId;
  check(op: Op, inputs: readonly UserInput[], budget?: CheckBudget): DetectionResult | null;
}

/** Maximum occurrences of one input examined per operation. */
export const MAX_OCCURRENCES = 5;

/** Start indices of up to `max` non-overlapping occurrences of `needle` in `haystack`. */
export function occurrences(haystack: string, needle: string, max = MAX_OCCURRENCES): number[] {
  const out: number[] = [];
  if (needle.length === 0) return out;
  let from = 0;
  while (out.length < max) {
    const i = haystack.indexOf(needle, from);
    if (i === -1) break;
    out.push(i);
    from = i + needle.length;
  }
  return out;
}

/** True when the budget's deadline has passed (and marks it aborted). */
export function overBudget(budget: CheckBudget | undefined): boolean {
  if (budget === undefined) return false;
  const now = performance.now();
  if (budget.deadline === 0) budget.deadline = now + budget.limitMs;
  else if (now > budget.deadline) budget.aborted = true;
  return budget.aborted;
}
