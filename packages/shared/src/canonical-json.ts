/**
 * Canonical JSON (docs/10): object keys sorted recursively by UTF-16 code unit, no
 * whitespace. Used as the exact byte input for Ed25519 config signatures, so it is strict:
 * non-JSON values (NaN, Infinity, bigint, functions, symbols, cycles) throw a TypeError
 * instead of being silently coerced.
 */
export function canonicalJson(value: unknown): string {
  return serialize(value, new Set<object>(), false);
}

function serialize(value: unknown, ancestors: Set<object>, inArray: boolean): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: non-finite number ${value}`);
      return JSON.stringify(value);
    case "undefined":
      if (inArray) return "null";
      throw new TypeError("canonicalJson: undefined is not a JSON value");
    case "object":
      return serializeObject(value, ancestors);
    default:
      throw new TypeError(`canonicalJson: unsupported type ${typeof value}`);
  }
}

function serializeObject(value: object, ancestors: Set<object>): string {
  if (ancestors.has(value)) throw new TypeError("canonicalJson: cyclic structure");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item: unknown) => serialize(item, ancestors, true)).join(",")}]`;
    }
    const record = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const item = record[key];
      if (item === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${serialize(item, ancestors, false)}`);
    }
    return `{${parts.join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}
