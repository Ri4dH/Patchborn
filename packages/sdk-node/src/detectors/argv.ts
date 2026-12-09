import { redactOperationSnippet, truncate } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";
import type { DetectionResult } from "./types.js";

/** execFile/spawn without a shell: the program and its argv (docs/04 §Sinks, M6.5). */
export interface ArgvOperation {
  kind: "argv";
  file: string;
  args: string[];
}

/** Options known to run commands, write files or change where a tool connects. */
export const DANGEROUS_OPTIONS =
  /^(--?(upload-pack|receive-pack|exec|exec-path|checkpoint-action|to-command|use-compress-program|output|output-document|config|rsh|rsync-path|post-file|ProxyCommand|e)\b|-o\s*ProxyCommand|-oProxyCommand|-c\s*core\.|-[A-Za-z]*[oOxX]$)/i;

const NEGATIVE_NUMBER = /^-\d+(\.\d+)?$/;

function snippet(op: ArgvOperation): string {
  return truncate(
    redactOperationSnippet([op.file, ...op.args].map((a) => JSON.stringify(a)).join(" ")),
    160,
  );
}

/**
 * Argument injection (monitor-only heuristic): a request value becomes an *option* (an
 * argument starting with "-" before any "--" end-of-options marker), or chooses the program
 * itself. Without a shell nothing else can be injected; a value used as a plain operand is
 * fine.
 */
export function checkArgv(op: ArgvOperation, inputs: readonly UserInput[]): DetectionResult | null {
  const end = op.args.indexOf("--");
  const optionArgs = end === -1 ? op.args : op.args.slice(0, end);
  for (const input of inputs) {
    const v = input.value.trim();
    if (v.length < 2) continue;
    if (op.file === input.value) {
      return {
        detector: "shell_injection",
        reason: "ARG_INJECTION",
        severity: "high",
        confidence: "medium",
        input,
        operationSnippet: snippet(op),
      };
    }
    if (!v.startsWith("-") || NEGATIVE_NUMBER.test(v)) continue;
    const arg = optionArgs.find((a) => a === input.value || a.startsWith(v));
    if (arg === undefined) continue;
    return {
      detector: "shell_injection",
      reason: "ARG_INJECTION",
      severity: DANGEROUS_OPTIONS.test(arg) ? "high" : "medium",
      confidence: "medium",
      input,
      operationSnippet: snippet(op),
    };
  }
  return null;
}

export const argvDetector = { id: "shell_injection" as const, check: checkArgv };
