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
  "prompt_injection",
] as const;
export type DetectorId = (typeof DETECTOR_IDS)[number];

/**
 * Detectors that only report and never block (docs/05 §Prompt injection): the SDK runs
 * them in monitor even when configured to block, and settings refuse `block` for them.
 */
export const MONITOR_ONLY_DETECTORS: readonly DetectorId[] = ["prompt_injection"];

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
  "PROMPT_INJECTION",
] as const;
export type DetectionReason = (typeof DETECTION_REASONS)[number];

/**
 * Heuristic reasons that only report, whatever the detector's mode or virtual patches:
 * argument injection into execFile/spawn without a shell (docs/04, M6.5).
 */
export const MONITOR_ONLY_REASONS: readonly DetectionReason[] = ["ARG_INJECTION"];

export const FRAMEWORK_NAMES = ["express", "fastify", "next", "http"] as const;
export type FrameworkName = (typeof FRAMEWORK_NAMES)[number];
