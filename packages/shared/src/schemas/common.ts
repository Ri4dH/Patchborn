import { z } from "zod";
import {
  CONFIDENCES,
  DECISIONS,
  DETECTION_REASONS,
  DETECTOR_IDS,
  type DetectorId,
  FRAMEWORK_NAMES,
  INPUT_SOURCES,
  MODES,
  SEVERITIES,
} from "../enums.js";

export const DetectorIdSchema = z.enum(DETECTOR_IDS);
export const ModeSchema = z.enum(MODES);
export const SeveritySchema = z.enum(SEVERITIES);
export const ConfidenceSchema = z.enum(CONFIDENCES);
export const InputSourceSchema = z.enum(INPUT_SOURCES);
export const DecisionSchema = z.enum(DECISIONS);
export const DetectionReasonSchema = z.enum(DETECTION_REASONS);
export const FrameworkNameSchema = z.enum(FRAMEWORK_NAMES);

/** Mode per detector; every detector must be present. */
/**
 * Mode per detector. A detector missing from stored settings or an older SDK's heartbeat
 * (e.g. one added later, like nosql_injection) defaults to `monitor`.
 */
export const ModeRecord = z.strictObject(
  Object.fromEntries(DETECTOR_IDS.map((d) => [d, ModeSchema.default("monitor")])) as Record<
    DetectorId,
    z.ZodDefault<typeof ModeSchema>
  >,
);

/** ISO-8601 timestamp (UTC "Z" or with offset). */
export const IsoDateTime = z.iso.datetime({ offset: true });

/** Generic bounded identifier (ULIDs, prefixed ULIDs, external IDs). */
export const Id = z.string().min(1).max(64);

/** Output of computeFingerprint(): 32 lowercase hex chars. */
export const Fingerprint = z.string().regex(/^[0-9a-f]{32}$/);

/** Git commit SHA (SHA-1 or SHA-256, abbreviated allowed) or "unknown". */
export const GitSha = z.string().regex(/^(?:[0-9a-f]{7,64}|unknown)$/);

/** Hex digest prefix used for hashed identifiers (IP, user id). */
export const HexHash = z.string().regex(/^[0-9a-f]{16,64}$/);

export const HttpMethod = z.string().regex(/^[A-Z]{1,16}$/);

export const StackFrame = z.object({
  file: z.string().max(500),
  line: z.int().nonnegative(),
  column: z.int().nonnegative(),
  function: z.string().max(200).nullable(),
});
export type StackFrame = z.infer<typeof StackFrame>;

export const NonNegativeInt = z.int().nonnegative();
