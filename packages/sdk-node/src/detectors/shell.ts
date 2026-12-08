import { redactOperationSnippet } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";
import { LruCache } from "../lexers/cache.js";
import { lexShell, type ShellToken } from "../lexers/posix-shell.js";
import {
  type CheckBudget,
  type DetectionResult,
  type Detector,
  occurrences,
  overBudget,
} from "./types.js";

/** A shell command line reaching `child_process` (docs/04 §Sinks). */
export interface ShellOperation {
  kind: "shell";
  command: string;
}

const cache = new LruCache<ShellToken[]>(500);
const MAX_CACHED = 8192;

function tokenize(command: string): ShellToken[] {
  const hit = cache.get(command);
  if (hit) return hit;
  const tokens = lexShell(command);
  if (command.length <= MAX_CACHED) cache.set(command, tokens);
  return tokens;
}

/** Expansions that run code inside double quotes. */
const DOUBLE_QUOTED_EXPANSION = /\$\(|`|\$\{/;
/** Globbing / brace / tilde characters in unquoted parts of a word. */
const UNQUOTED_GLOB = /[*?[\]{}~]/;
/** A plain single word: cannot inject (filenames, hosts, numbers). */
const SAFE_WORD = /^[\w.,:@%+=/-]+$/;

type Finding = {
  reason: "SHELL_METACHAR" | "SHELL_SUBSTITUTION" | "ARG_INJECTION";
  confidence: "high" | "medium";
};

const isBoundary = (t: ShellToken | undefined): boolean =>
  t === undefined || t.type === "whitespace" || t.type === "operator" || t.type === "comment";

/** Whether the occurrence is exactly one whole shell word. */
function wholeWord(
  tokens: ShellToken[],
  firstIdx: number,
  lastIdx: number,
  s: number,
  e: number,
): boolean {
  const first = tokens[firstIdx] as ShellToken;
  const last = tokens[lastIdx] as ShellToken;
  return (
    s === first.start &&
    e === last.end &&
    isBoundary(tokens[firstIdx - 1]) &&
    isBoundary(tokens[lastIdx + 1])
  );
}

/**
 * ADR-0007: the input is harmless when it stays inside one shell word and adds no
 * expansion. It may touch quotes (e.g. the `'\''` escape for an apostrophe): without
 * whitespace, operators or substitutions the word's structure cannot change.
 */
function classify(
  text: string,
  tokens: ShellToken[],
  lo: number,
  s: number,
  e: number,
  value: string,
): Finding | null {
  let hi = lo;
  for (let i = lo; i < tokens.length; i++) {
    const t = tokens[i] as ShellToken;
    if (t.start >= e) break;
    hi = i;
    if (t.type === "substitution") return { reason: "SHELL_SUBSTITUTION", confidence: "high" };
    if (t.type === "operator" || t.type === "comment" || t.type === "whitespace") {
      return { reason: "SHELL_METACHAR", confidence: "high" };
    }
    const part = text.slice(Math.max(s, t.start), Math.min(e, t.end));
    if (t.type === "double_quoted" && DOUBLE_QUOTED_EXPANSION.test(part)) {
      return { reason: "SHELL_SUBSTITUTION", confidence: "high" };
    }
    if (t.type === "word" && UNQUOTED_GLOB.test(part))
      return { reason: "SHELL_METACHAR", confidence: "high" };
  }
  if (value.length > 1 && value.startsWith("-") && wholeWord(tokens, lo, hi, s, e)) {
    return { reason: "ARG_INJECTION", confidence: "medium" };
  }
  return null;
}

/** Index of the first token overlapping position `s`. */
function firstToken(tokens: ShellToken[], s: number): number {
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((tokens[mid] as ShellToken).end <= s) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Shell injection detector (docs/05 §Shell injection): input that crosses words, touches an
 * operator or substitution, breaks out of quotes, or adds unquoted metacharacters.
 */
export const shellDetector: Detector<ShellOperation> = {
  id: "shell_injection",
  check(
    op: ShellOperation,
    inputs: readonly UserInput[],
    budget?: CheckBudget,
  ): DetectionResult | null {
    const text = op.command;
    let tokens: ShellToken[] | null = null;
    for (const input of inputs) {
      const value = input.value;
      if (value.length === 0 || !text.includes(value)) continue;
      if (SAFE_WORD.test(value) && !value.startsWith("-")) continue;
      if (overBudget(budget)) return null;
      tokens ??= tokenize(text);
      for (const s of occurrences(text, value)) {
        const e = s + value.length;
        const finding = classify(text, tokens, firstToken(tokens, s), s, e, value);
        if (finding === null) continue;
        return {
          detector: "shell_injection",
          reason: finding.reason,
          severity: "critical",
          confidence: finding.confidence,
          input,
          operationSnippet: redactOperationSnippet(
            text.slice(Math.max(0, s - 80), Math.min(text.length, e + 80)),
          ),
        };
      }
    }
    return null;
  },
};
