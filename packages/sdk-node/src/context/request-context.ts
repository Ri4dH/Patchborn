import type { IncomingMessage, ServerResponse } from "node:http";
import type { UserInput } from "../inputs/types.js";

/** Per-request state kept in AsyncLocalStorage (docs/04 §Request context). */
export interface RequestContext {
  /** Reference to the request object; never copied. */
  readonly req: IncomingMessage;
  readonly res: ServerResponse | null;
  readonly startedAt: number;
  /** Lazily extracted user inputs; null until the first sink call needs them. */
  inputs: readonly UserInput[] | null;
  /** Identity of req.body/params/cookies when `inputs` was extracted (re-extract on change). */
  inputsKey: readonly unknown[] | null;
  blocked: boolean;
  userIdHash: string | null;
  probeNonce: string | null;
  /** Verified self-attack run of this request (docs/08); its detections never block. */
  probeRunId: string | null;
  /** Fingerprints already reported for this request (one event per fingerprint). */
  reported: Set<string> | null;
  /**
   * Inputs from frameworks that keep them off the raw request (Fastify's `request.body`,
   * App Router `request.json()`); null when the framework stores them on `req` (Express).
   */
  framework: FrameworkInputs | null;
  /** Request values that are MongoDB operator objects (NoSQL detector), memoized. */
  operatorInputs: readonly import("../inputs/operators.js").OperatorInput[] | null;
  operatorInputsKey: readonly unknown[] | null;
}

/** Parsed inputs captured by framework adapters. */
export interface FrameworkInputs {
  query?: unknown;
  body?: unknown;
  params?: unknown;
}

/** Creates a context for an incoming request. */
export function createRequestContext(
  req: IncomingMessage,
  res: ServerResponse | null,
): RequestContext {
  return {
    req,
    res,
    startedAt: Date.now(),
    inputs: null,
    inputsKey: null,
    blocked: false,
    userIdHash: null,
    probeNonce: null,
    probeRunId: null,
    reported: null,
    framework: null,
    operatorInputs: null,
    operatorInputsKey: null,
  };
}
