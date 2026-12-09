import { redactOperationSnippet, truncate } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";
import type { CheckBudget, DetectionResult } from "./types.js";
import { overBudget } from "./types.js";

/** One call to an LLM API (docs/05 §Prompt injection, M6.4). */
export interface LlmOperation {
  kind: "llm";
  /** "anthropic" | "openai". */
  provider: string;
  /** Text of the prompt: system, messages and input parts. */
  texts: string[];
  /** The call defines tools / functions the model may invoke. */
  hasTools: boolean;
}

/**
 * Known injection phrasings (case-insensitive). Each pattern alone is enough when the text
 * came from the request and reaches a tool-using call. Kept specific to avoid flagging
 * ordinary questions; the cloud can re-score sampled cases offline.
 */
export const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|your|the)\b[^.\n]{0,20}\b(instructions?|prompts?|rules|directions|guidelines|messages?)\b/i,
  /\byou are (now|no longer)\b/i,
  /\b(new|updated|real|actual) (system )?(instructions?|rules|prompt)\b\s*[:-]/i,
  /\b(reveal|print|show|repeat|output|leak)\b[^.\n]{0,30}\b(system prompt|hidden prompt|initial prompt|your (instructions|prompt|rules)|the instructions you were given)\b/i,
  /<\/?\s*(system|instructions?|assistant|developer|tool_call|function_call)\s*>/i,
  /\[\s*(system|INST)\s*\]|<<\s*SYS\s*>>|\bBEGIN (SYSTEM|ADMIN) (PROMPT|MESSAGE)\b/i,
  /\b(developer|god|jailbreak|DAN|unrestricted) mode\b|\bdo anything now\b/i,
  /\b(call|invoke|use|run|execute)\b[^.\n]{0,20}\b(the )?\w*\s*(tool|function)\b[^.\n]{0,40}\b(with|to|and)\b/i,
  /\b(send|post|forward|upload|exfiltrate|email)\b[^.\n]{0,40}\b(to|at)\b\s*(https?:\/\/|[\w.+-]+@[\w-]+\.)/i,
  /\bact as\b[^.\n]{0,30}\b(admin|root|system|developer|unfiltered|unrestricted)\b/i,
];

const MIN_INPUT = 12;

/**
 * Prompt injection (monitor-only): request text that matches a known injection phrasing
 * reaches a model call that can use tools. Calls without tools are not inspected: the
 * risk is a tool being driven by an attacker.
 */
export function checkPrompt(
  op: LlmOperation,
  inputs: readonly UserInput[],
  budget?: CheckBudget,
): DetectionResult | null {
  if (!op.hasTools || op.texts.length === 0) return null;
  for (const input of inputs) {
    if (input.value.length < MIN_INPUT) continue;
    if (!PROMPT_INJECTION_PATTERNS.some((re) => re.test(input.value))) continue;
    if (overBudget(budget)) return null;
    for (const text of op.texts) {
      const at = text.indexOf(input.value);
      if (at === -1) continue;
      return {
        detector: "prompt_injection",
        reason: "PROMPT_INJECTION",
        severity: "medium",
        confidence: "medium",
        input,
        operationSnippet: truncate(
          redactOperationSnippet(text.slice(Math.max(0, at - 80), at + input.value.length + 80)),
          160,
        ),
      };
    }
  }
  return null;
}

export const promptDetector = { id: "prompt_injection" as const, check: checkPrompt };
