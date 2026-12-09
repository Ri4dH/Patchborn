import { BRAND, type DetectorId } from "@patchborn/shared";

/** A detection-oriented, harmless payload (docs/08 §Attack plan generation). */
export interface Payload {
  id: string;
  detector: DetectorId;
  value: string;
}

const MARK = BRAND.name.toLowerCase();

/**
 * Canonical payloads: they change the structure of a query, command, path or URL (so the
 * SDK observes them at the sink) but are read-only or inert when executed: no DROP, rm or
 * writes. The model may later choose *where* to send them, never *what* (docs/08).
 */
export const PAYLOADS: readonly Payload[] = [
  { id: "sql_quotes", detector: "sql_injection", value: `'"` },
  { id: "sql_or", detector: "sql_injection", value: "1 OR 1=1" },
  { id: "sql_and_string", detector: "sql_injection", value: "x' AND '1'='1" },
  { id: "sql_comment", detector: "sql_injection", value: "name;--" },
  { id: "shell_subst", detector: "shell_injection", value: `$(echo ${MARK})` },
  { id: "shell_semicolon", detector: "shell_injection", value: `;echo ${MARK}` },
  { id: "shell_backtick", detector: "shell_injection", value: `\`echo ${MARK}\`` },
  { id: "path_dotdot", detector: "path_traversal", value: `../${MARK}-probe` },
  { id: "path_encoded", detector: "path_traversal", value: `..%2f..%2f${MARK}-probe` },
  { id: "path_absolute", detector: "path_traversal", value: "/etc/hostname" },
  { id: "ssrf_loopback", detector: "ssrf", value: `http://127.0.0.1:1/${MARK}` },
  { id: "ssrf_metadata", detector: "ssrf", value: `http://169.254.169.254/${MARK}-probe` },
];

/** Values that must never appear in a payload (docs/08 rule 6), checked by a test. */
export const FORBIDDEN_IN_PAYLOADS =
  /\b(drop|delete|truncate|update|insert|alter|rm|mkfs|shutdown|reboot|curl|wget)\b|>\s*\//i;
