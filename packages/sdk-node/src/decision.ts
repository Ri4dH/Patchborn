import { createHash } from "node:crypto";
import {
  computeFingerprint,
  MONITOR_ONLY_DETECTORS,
  MONITOR_ONLY_REASONS,
  newId,
  redactInputSnippet,
  routeKey,
} from "@patchborn/shared";
import type { DetectionEvent, StackFrame } from "@patchborn/shared/schemas";
import type { Agent } from "./agent.js";
import type { RequestContext } from "./context/request-context.js";
import { routeInfo } from "./context/route.js";
import { type ArgvOperation, argvDetector } from "./detectors/argv.js";
import { type NoSqlOperation, nosqlDetector } from "./detectors/nosql.js";
import { type PathOperation, pathDetector } from "./detectors/path.js";
import { type LlmOperation, promptDetector } from "./detectors/prompt.js";
import { type ShellOperation, shellDetector } from "./detectors/shell.js";
import { type SqlOperation, sqlDetector } from "./detectors/sql.js";
import { ssrfDetector, type UrlOperation } from "./detectors/ssrf.js";
import { type CheckBudget, type DetectionResult, newBudget } from "./detectors/types.js";
import { getInputs } from "./inputs/index.js";
import { getOperatorInputs } from "./inputs/operators.js";
import { captureAppFrames } from "./stack/capture.js";

/** Operations a sink hands to the agent (docs/04 §Sinks). Extended by later detectors. */
export type Operation =
  | SqlOperation
  | ShellOperation
  | PathOperation
  | UrlOperation
  | NoSqlOperation
  | LlmOperation
  | ArgvOperation;

/** Outcome of inspecting one sink call. */
export type Decision =
  | { action: "allow" }
  | { action: "detect"; event: DetectionEvent }
  | { action: "block"; event: DetectionEvent };

export const ALLOW: Decision = { action: "allow" };

/** Per-check time budget (docs/09 T9): abort → allow. */
const CHECK_BUDGET_MS = 5;

function runDetector(
  op: Operation,
  ctx: RequestContext,
  budget: CheckBudget,
): DetectionResult | null {
  const inputs = getInputs(ctx);
  if (op.kind === "nosql") return nosqlDetector.check(op, getOperatorInputs(ctx), inputs, budget);
  if (inputs.length === 0) return null;
  switch (op.kind) {
    case "sql":
      return sqlDetector.check(op, inputs, budget);
    case "shell":
      return shellDetector.check(op, inputs, budget);
    case "path":
      return pathDetector.check(op, inputs, budget);
    case "url":
      return ssrfDetector.check(op, inputs, budget);
    case "llm":
      return promptDetector.check(op, inputs, budget);
    case "argv":
      return argvDetector.check(op, inputs);
  }
}

function hashIp(ctx: RequestContext, salt: string | null): string | null {
  const ip = ctx.req.socket?.remoteAddress;
  if (!salt || !ip) return null;
  return createHash("sha256")
    .update(ip + salt)
    .digest("hex");
}

/**
 * Decision logic (docs/04 §Decision logic): run the detector, compute the fingerprint,
 * resolve the mode (virtual patches force block), build and emit the event.
 */
export function inspect(agent: Agent, ctx: RequestContext, sink: string, op: Operation): Decision {
  const budget = newBudget(CHECK_BUDGET_MS);
  const t0 = performance.now();
  const result = runDetector(op, ctx, budget);
  agent.recordInspect((performance.now() - t0) * 1000);
  if (budget.aborted) agent.log.debug(`check budget exceeded in ${sink}; allowed`);
  if (result === null) return ALLOW;
  return decide(agent, ctx, sink, result);
}

/**
 * Turns a detector result into a decision and event. `frames` overrides stack capture for
 * checks that run outside the app's stack (SSRF connect-time guard).
 */
export function decide(
  agent: Agent,
  ctx: RequestContext,
  sink: string,
  result: DetectionResult,
  frames?: StackFrame[],
): Decision {
  const appFrames = frames ?? captureAppFrames();
  const appFrame = appFrames[0] ?? null;
  const route = routeInfo(ctx.req);
  const fingerprint = computeFingerprint({
    detector: result.detector,
    sink,
    appFrameFile: appFrame?.file ?? null,
    appFrameFunction: appFrame?.function ?? null,
    routeTemplate: routeKey(route.method, route.template),
  });
  const configured = agent.modeFor(result.detector, fingerprint);
  if (configured === "off") return ALLOW;
  // verified self-attack probes are observed, never blocked: the sink must be reached (docs/08)
  const mode =
    ctx.probeRunId ||
    MONITOR_ONLY_DETECTORS.includes(result.detector) ||
    MONITOR_ONLY_REASONS.includes(result.reason)
      ? "monitor"
      : configured;
  const blocked = mode === "block";

  const event: DetectionEvent = {
    type: "detection",
    id: newId("det"),
    at: new Date().toISOString(),
    detector: result.detector,
    decision: blocked ? "blocked" : "detected",
    reason: result.reason,
    severity: result.severity,
    confidence: result.confidence,
    fingerprint,
    virtualPatch: blocked && agent.config.virtualPatches.has(fingerprint),
    sink,
    route,
    input: {
      source: result.input.source,
      path: result.input.path.slice(0, 200),
      snippet: redactInputSnippet(result.input.value),
    },
    operationSnippet: result.operationSnippet,
    appFrame,
    appFrames: appFrames.slice(0, 10),
    gitSha: agent.gitSha,
    ipHash: hashIp(ctx, agent.config.ipHashSalt),
    userIdHash: ctx.userIdHash,
    probeRunId: ctx.probeRunId,
  };

  agent.counters.detections++;
  if (blocked) {
    agent.counters.blocks++;
    ctx.blocked = true;
  }
  // one event per fingerprint per request; "detected" events are sampled
  ctx.reported ??= new Set();
  const first = !ctx.reported.has(fingerprint);
  ctx.reported.add(fingerprint);
  if (first && (blocked || Math.random() < agent.config.sampleRate)) agent.emitDetection(event);
  return blocked ? { action: "block", event } : { action: "detect", event };
}
