/**
 * Shared enums from docs/10, as `as const` tuples so they work without Zod
 * (the SDK must not depend on Zod at runtime).
 */
export const DETECTOR_IDS = [
  "sql_injection",
  "shell_injection",
  "path_traversal",
  "ssrf",
  "nosql_injection",
] as const;
export type DetectorId = (typeof DETECTOR_IDS)[number];

export const MODES = ["off", "monitor", "block"] as const;
export type Mode = (typeof MODES)[number];

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CONFIDENCES = ["high", "medium"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const INPUT_SOURCES = ["query", "body", "params", "cookies", "headers", "url"] as const;
export type InputSource = (typeof INPUT_SOURCES)[number];

export const DECISIONS = ["detected", "blocked"] as const;
export type Decision = (typeof DECISIONS)[number];

export const DETECTION_REASONS = [
  "SQL_TOKEN_SPAN",
  "SHELL_METACHAR",
  "SHELL_SUBSTITUTION",
  "ARG_INJECTION",
  "PATH_ESCAPE",
  "PATH_ABSOLUTE",
  "PATH_NUL",
  "SSRF_PRIVATE_IP",
  "SSRF_METADATA",
  "NOSQL_OPERATOR",
  "NOSQL_WHERE",
] as const;
export type DetectionReason = (typeof DETECTION_REASONS)[number];

export const FRAMEWORK_NAMES = ["express", "fastify", "next", "http"] as const;
export type FrameworkName = (typeof FRAMEWORK_NAMES)[number];
