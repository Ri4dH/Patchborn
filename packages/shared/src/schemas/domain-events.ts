import { z } from "zod";
import {
  DetectorIdSchema,
  Fingerprint,
  Id,
  IsoDateTime,
  NonNegativeInt,
  SeveritySchema,
  StackFrame,
} from "./common.js";

export const STREAM_TYPES = ["incident", "virtual_patch", "fix_attempt"] as const;
export const StreamType = z.enum(STREAM_TYPES);
export type StreamType = z.infer<typeof StreamType>;

/** 'system' | 'sdk' | 'agent' | 'user:<id>' */
export const Actor = z.string().regex(/^(?:system|sdk|agent|user:[A-Za-z0-9_-]{1,64})$/);

const Sha = z.string().regex(/^[0-9a-f]{7,64}$/);
const PositiveInt = z.int().positive();
const Text = (max: number) => z.string().max(max);

export const FIX_FAILURE_REASONS = [
  "patch_rejected",
  "verification_failed",
  "agent_refused",
  "agent_error",
  "budget_exceeded",
  "cannot_fix",
  "quota_exceeded",
] as const;

/** Payload schema per domain event type (docs/10 §Domain events). */
export const DomainEventPayloads = {
  // incident stream
  IncidentOpened: z.object({
    appId: Id,
    environmentId: Id,
    fingerprint: Fingerprint,
    detector: DetectorIdSchema,
    severity: SeveritySchema,
    route: Text(220).nullable(),
    sink: Text(100),
    appFrame: StackFrame.nullable(),
    origin: z.enum(["production", "self_attack"]),
    firstDetectionId: Id,
  }),
  DetectionRecorded: z.object({
    count: PositiveInt,
    blocked: NonNegativeInt,
    lastSeen: IsoDateTime,
    sampleDetectionIds: z.array(Id).max(20),
  }),
  IncidentIgnored: z.object({ reason: z.string().min(1).max(500), by: Id }),
  FixAttemptStarted: z.object({ fixAttemptId: Id, attemptNo: PositiveInt }),
  FixAttemptFailed: z.object({
    fixAttemptId: Id,
    reason: z.enum(FIX_FAILURE_REASONS),
    detail: Text(2000),
  }),
  PullRequestOpened: z.object({
    fixAttemptId: Id,
    prNumber: PositiveInt,
    prUrl: z.url(),
    branch: Text(255),
    headSha: Sha,
  }),
  PullRequestMerged: z.object({ prNumber: PositiveInt, mergeCommitSha: Sha }),
  PullRequestClosed: z.object({ prNumber: PositiveInt }),
  FixDeployed: z.object({ deployedSha: Sha, instanceId: Id }),
  FixIneffective: z.object({ detectionId: Id }),
  IncidentResolved: z.object({ quietPeriodHours: z.number().positive() }),
  IncidentReopened: z.object({ detectionId: Id }),
  NeedsHuman: z.object({ reason: Text(500) }),
  // fix_attempt stream
  FixSessionCreated: z.object({ sessionId: Id, agentVersion: z.union([Text(64), z.int()]) }),
  FixPatchProduced: z.object({
    patchSha256: z.string().regex(/^[0-9a-f]{64}$/),
    filesChanged: NonNegativeInt,
    linesChanged: NonNegativeInt,
  }),
  FixPatchRejected: z.object({ check: Text(100), detail: Text(2000) }),
  FixVerified: z.object({ before: z.int(), after: z.int(), baseline: z.int() }),
  FixVerificationFailed: z.object({ detail: Text(2000) }),
  FixCostRecorded: z.object({ listCostUsd: z.number().nonnegative() }),
  // virtual_patch stream
  VirtualPatchActivated: z.object({
    environmentId: Id,
    fingerprint: Fingerprint,
    reason: Text(200),
  }),
  VirtualPatchLifted: z.object({ reason: z.enum(["resolved", "manual"]) }),
} as const;

export type DomainEventType = keyof typeof DomainEventPayloads;

/** Which stream each event type belongs to. */
export const STREAM_OF_EVENT: Record<DomainEventType, StreamType> = {
  IncidentOpened: "incident",
  DetectionRecorded: "incident",
  IncidentIgnored: "incident",
  FixAttemptStarted: "incident",
  FixAttemptFailed: "incident",
  PullRequestOpened: "incident",
  PullRequestMerged: "incident",
  PullRequestClosed: "incident",
  FixDeployed: "incident",
  FixIneffective: "incident",
  IncidentResolved: "incident",
  IncidentReopened: "incident",
  NeedsHuman: "incident",
  FixSessionCreated: "fix_attempt",
  FixPatchProduced: "fix_attempt",
  FixPatchRejected: "fix_attempt",
  FixVerified: "fix_attempt",
  FixVerificationFailed: "fix_attempt",
  FixCostRecorded: "fix_attempt",
  VirtualPatchActivated: "virtual_patch",
  VirtualPatchLifted: "virtual_patch",
};

const envelope = {
  id: Id,
  orgId: Id,
  streamType: StreamType,
  streamId: Id,
  version: PositiveInt,
  actor: Actor,
  createdAt: IsoDateTime,
};

function eventSchema<T extends DomainEventType>(type: T) {
  return z.object({ ...envelope, type: z.literal(type), payload: DomainEventPayloads[type] });
}

const eventSchemas = [
  eventSchema("IncidentOpened"),
  eventSchema("DetectionRecorded"),
  eventSchema("IncidentIgnored"),
  eventSchema("FixAttemptStarted"),
  eventSchema("FixAttemptFailed"),
  eventSchema("PullRequestOpened"),
  eventSchema("PullRequestMerged"),
  eventSchema("PullRequestClosed"),
  eventSchema("FixDeployed"),
  eventSchema("FixIneffective"),
  eventSchema("IncidentResolved"),
  eventSchema("IncidentReopened"),
  eventSchema("NeedsHuman"),
  eventSchema("FixSessionCreated"),
  eventSchema("FixPatchProduced"),
  eventSchema("FixPatchRejected"),
  eventSchema("FixVerified"),
  eventSchema("FixVerificationFailed"),
  eventSchema("FixCostRecorded"),
  eventSchema("VirtualPatchActivated"),
  eventSchema("VirtualPatchLifted"),
] as const;

/** A stored domain event (row of `domain_events`), validated by type and stream. */
export const DomainEvent = z
  .discriminatedUnion("type", eventSchemas)
  .refine((e) => STREAM_OF_EVENT[e.type] === e.streamType, {
    message: "streamType does not match event type",
    path: ["streamType"],
  });
export type DomainEvent = z.infer<typeof DomainEvent>;
