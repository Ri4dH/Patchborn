import { redactOperationSnippet, truncate } from "@patchborn/shared";
import { canonicalJson, hasOperatorKey, type OperatorInput } from "../inputs/operators.js";
import type { UserInput } from "../inputs/types.js";
import { type CheckBudget, type DetectionResult, overBudget } from "./types.js";

/** Filters, updates and `$match` stages of one MongoDB call (docs/05 §NoSQL). */
export interface NoSqlOperation {
  kind: "nosql";
  filters: unknown[];
}

const LIMITS = { maxDepth: 12, maxNodes: 2000 } as const;
/** JavaScript-evaluating operators whose string argument must not come from the request. */
const JS_OPERATORS = new Set(["$where", "$function", "$accumulator"]);
const MIN_WHERE_INPUT = 3;

function snippet(op: NoSqlOperation): string {
  return truncate(
    redactOperationSnippet(
      canonicalJson(op.filters.length === 1 ? op.filters[0] : op.filters, 2000) ?? "[filter]",
    ),
    160,
  );
}

/**
 * NoSQL injection (MongoDB): a request value that is an *object* with `$` operators
 * (e.g. `{"$ne": null}` sent instead of a password) appears in a query filter, matched by
 * reference or by canonical JSON; or request text is used as a `$where` / `$function`
 * body. Operator objects the app builds itself from scalar input are never flagged.
 */
export function checkNoSql(
  op: NoSqlOperation,
  operatorInputs: readonly OperatorInput[],
  strings: readonly UserInput[],
  budget?: CheckBudget,
): DetectionResult | null {
  if (operatorInputs.length === 0 && strings.length === 0) return null;
  const byRef = new Map<object, OperatorInput>(operatorInputs.map((i) => [i.value, i]));
  const byJson = new Map<string, OperatorInput>(operatorInputs.map((i) => [i.json, i]));
  let nodes = 0;
  let hit: DetectionResult | null = null;
  const found = (input: UserInput, reason: "NOSQL_OPERATOR" | "NOSQL_WHERE"): DetectionResult => ({
    detector: "nosql_injection",
    reason,
    severity: "critical",
    confidence: "high",
    input,
    operationSnippet: snippet(op),
  });
  const lastSegment = (path: string) => path.slice(path.lastIndexOf(".") + 1);
  const walk = (v: unknown, depth: number, parentKey: string | null): void => {
    if (
      hit ||
      v === null ||
      typeof v !== "object" ||
      depth > LIMITS.maxDepth ||
      ++nodes > LIMITS.maxNodes
    )
      return;
    if (overBudget(budget)) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1, parentKey);
      return;
    }
    const ref = byRef.get(v);
    if (ref) {
      hit = found({ source: ref.source, path: ref.path, value: ref.json }, "NOSQL_OPERATOR");
      return;
    }
    if (hasOperatorKey(v) && byJson.size > 0) {
      const json = canonicalJson(v);
      const match = json === null ? undefined : byJson.get(json);
      // structural match (frameworks may re-parse the query per access, so identity is lost).
      // Under a different field name the app renamed it, or (rarely) its own operator object
      // happens to equal a stray one in the request: reported with medium confidence.
      if (match) {
        hit = found(
          { source: match.source, path: match.path, value: match.json },
          "NOSQL_OPERATOR",
        );
        if (match.path !== "" && parentKey !== null && lastSegment(match.path) !== parentKey)
          hit.confidence = "medium";
        return;
      }
    }
    let keys: string[];
    try {
      keys = Object.keys(v);
    } catch {
      return; // hostile object (throwing Proxy trap): skip it, keep scanning the rest
    }
    for (const k of keys) {
      let child: unknown;
      try {
        child = (v as Record<string, unknown>)[k];
      } catch {
        continue;
      }
      if (JS_OPERATORS.has(k)) {
        const code =
          typeof child === "string"
            ? child
            : typeof (child as { body?: unknown })?.body === "string"
              ? (child as { body: string }).body
              : null;
        if (code !== null) {
          const s = strings.find(
            (i) => i.value.length >= MIN_WHERE_INPUT && code.includes(i.value),
          );
          if (s) {
            hit = found(s, "NOSQL_WHERE");
            return;
          }
        }
      }
      walk(child, depth + 1, k);
    }
  };
  for (const f of op.filters) walk(f, 0, null);
  return hit;
}

/** Detector object (same shape as the others, so tests can stub `check`). */
export const nosqlDetector = { id: "nosql_injection" as const, check: checkNoSql };
