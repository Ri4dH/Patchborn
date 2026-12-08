import { z } from "zod";
import {
  ConfidenceSchema,
  DecisionSchema,
  DetectionReasonSchema,
  DetectorIdSchema,
  Fingerprint,
  FrameworkNameSchema,
  GitSha,
  HexHash,
  HttpMethod,
  Id,
  InputSourceSchema,
  IsoDateTime,
  ModeRecord,
  NonNegativeInt,
  SeveritySchema,
  StackFrame,
} from "./common.js";

/** Maximum events per batch (docs/06). */
export const MAX_EVENTS_PER_BATCH = 500;

export const RouteObservation = z.object({
  method: HttpMethod,
  template: z.string().max(200),
  paramNames: z.array(z.string().max(100)).max(50),
  hits: NonNegativeInt,
});
export type RouteObservation = z.infer<typeof RouteObservation>;

/** POST /v1/sdk/heartbeat body. */
export const HeartbeatRequest = z.object({
  instanceId: Id,
  sdkVersion: z.string().max(50),
  nodeVersion: z.string().max(50),
  framework: z
    .array(z.object({ name: FrameworkNameSchema, version: z.string().max(50).optional() }))
    .max(10),
  libraries: z.array(z.object({ name: z.string().max(100), version: z.string().max(50) })).max(50),
  gitSha: GitSha,
  hostnameHash: z.string().regex(/^[0-9a-f]{16}$/),
  configVersion: NonNegativeInt.nullable(),
  mode: ModeRecord,
  uptimeSec: z.number().nonnegative(),
  counters: z.object({
    requests: NonNegativeInt,
    sinkCalls: NonNegativeInt,
    detections: NonNegativeInt,
    blocks: NonNegativeInt,
    internalErrors: NonNegativeInt,
    droppedEvents: NonNegativeInt,
    configSignatureErrors: NonNegativeInt,
    p99InspectMicros: z.number().nonnegative(),
  }),
  routes: z.array(RouteObservation).max(200).optional(),
});
export type HeartbeatRequest = z.infer<typeof HeartbeatRequest>;

export const DetectionEvent = z.object({
  type: z.literal("detection"),
  id: Id,
  at: IsoDateTime,
  detector: DetectorIdSchema,
  decision: DecisionSchema,
  reason: DetectionReasonSchema,
  severity: SeveritySchema,
  confidence: ConfidenceSchema,
  fingerprint: Fingerprint,
  virtualPatch: z.boolean(),
  sink: z.string().min(1).max(100),
  route: z.object({
    method: HttpMethod,
    template: z.string().max(200).nullable(),
    path: z.string().max(200),
  }),
  input: z.object({
    source: InputSourceSchema,
    path: z.string().max(200),
    snippet: z.string().max(256),
  }),
  operationSnippet: z.string().max(160),
  appFrame: StackFrame.nullable(),
  appFrames: z.array(StackFrame).max(10),
  gitSha: GitSha,
  ipHash: HexHash.nullable(),
  userIdHash: HexHash.nullable(),
  probeRunId: Id.nullable(),
});
export type DetectionEvent = z.infer<typeof DetectionEvent>;

export const ProbeSeenEvent = z.object({
  type: z.literal("probe_seen"),
  id: Id,
  at: IsoDateTime,
  runId: Id,
  nonce: z.string().min(1).max(128),
});
export type ProbeSeenEvent = z.infer<typeof ProbeSeenEvent>;

export const SdkEvent = z.discriminatedUnion("type", [DetectionEvent, ProbeSeenEvent]);
export type SdkEvent = z.infer<typeof SdkEvent>;

/** POST /v1/sdk/events body, fully validated. */
export const EventBatch = z.object({
  instanceId: Id,
  sentAt: IsoDateTime,
  events: z.array(SdkEvent).min(1).max(MAX_EVENTS_PER_BATCH),
});
export type EventBatch = z.infer<typeof EventBatch>;

/**
 * Envelope-only validation so the API can accept valid events and report invalid ones
 * individually in `rejected` (docs/10 response shape).
 */
export const EventBatchEnvelope = z.object({
  instanceId: Id,
  sentAt: IsoDateTime,
  events: z.array(z.unknown()).min(1).max(MAX_EVENTS_PER_BATCH),
});
export type EventBatchEnvelope = z.infer<typeof EventBatchEnvelope>;

export const EventBatchResponse = z.object({
  accepted: NonNegativeInt,
  rejected: z.array(z.object({ id: z.string(), error: z.string() })),
});
export type EventBatchResponse = z.infer<typeof EventBatchResponse>;
