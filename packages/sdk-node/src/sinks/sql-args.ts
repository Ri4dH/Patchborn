import type { SqlOperation } from "../detectors/sql.js";

/** SQL text from `query(text, …)` or `query({ text | sql, … }, …)`. */
export function sqlText(first: unknown): string | null {
  if (typeof first === "string") return first;
  if (first !== null && typeof first === "object") {
    const o = first as { text?: unknown; sql?: unknown };
    if (typeof o.text === "string") return o.text;
    if (typeof o.sql === "string") return o.sql;
  }
  return null;
}

export function sqlOperation(
  dialect: SqlOperation["dialect"],
  first: unknown,
): SqlOperation | null {
  const text = sqlText(first);
  return text === null ? null : { kind: "sql", dialect, text };
}
