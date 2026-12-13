import { createHash } from "node:crypto";
import { DETECTOR_IDS, type DetectorId, type Mode } from "@patchborn/shared";
import type { AgentStatus } from "./agent.js";
import { createRequestContext } from "./context/request-context.js";
import { expressErrorHandler } from "./express-error-handler.js";
import { getAgent, getState } from "./state.js";
import { SDK_VERSION } from "./version.js";

export type { AgentStatus, Counters, LoadedLibrary } from "./agent.js";
export { BLOCKED_CODE, isPatchbornBlockedError, PatchbornBlockedError } from "./errors.js";
export type { ErrorMiddleware } from "./express-error-handler.js";

const OFF_MODES = Object.fromEntries(DETECTOR_IDS.map((d) => [d, "off"])) as Record<
  DetectorId,
  Mode
>;

function status(): AgentStatus {
  const agent = getAgent();
  if (agent) return agent.status();
  return {
    installed: false,
    enabled: false,
    sdkVersion: SDK_VERSION,
    instanceId: null,
    localOnly: true,
    configVersion: null,
    modes: { ...OFF_MODES },
    hooks: { cjs: false, esm: false },
    libraries: [],
    counters: {
      requests: 0,
      sinkCalls: 0,
      detections: 0,
      blocks: 0,
      internalErrors: 0,
      droppedEvents: 0,
      configSignatureErrors: 0,
    },
  };
}

/** Attaches the app's user id to the current request; only a salted hash is kept. */
function setUser(user: { id: string | number }): void {
  try {
    const agent = getAgent();
    const ctx = getState().als.getStore();
    if (!agent || !ctx) return;
    const salt = agent.config.ipHashSalt ?? agent.localSalt;
    ctx.userIdHash = createHash("sha256")
      .update(`${String(user.id)}${salt}`)
      .digest("hex");
  } catch (err) {
    getAgent()?.internalError("setUser", err);
  }
}

/** Flushes pending events (serverless, tests). Resolves within ~2 s and never rejects. */
async function shutdown(): Promise<void> {
  try {
    await getAgent()?.shutdown();
  } catch (err) {
    getAgent()?.internalError("shutdown", err);
  }
}

/**
 * Runs `fn` with `input` treated as untrusted user input, for code outside HTTP requests
 * (background jobs, queue consumers, cron). Sinks reached from `fn` are checked against the
 * payload like a request body; events show method `JOB` and path `/jobs/<name>`. Returns what
 * `fn` returns (promises included) and passes its errors through. Fails open: any SDK problem
 * runs `fn` unchanged.
 */
function withInput<T>(name: string, input: unknown, fn: () => T): T {
  let ctx: ReturnType<typeof createRequestContext> | null = null;
  try {
    if (getAgent()) {
      const safeName =
        String(name ?? "job")
          .replace(/[^\w.-]+/g, "-")
          .slice(0, 100) || "job";
      ctx = createRequestContext(
        { url: `/jobs/${safeName}`, method: "JOB", headers: {}, body: input } as never,
        null,
      );
    }
  } catch (err) {
    getAgent()?.internalError("withInput", err);
    ctx = null;
  }
  return ctx ? getState().als.run(ctx, fn) : fn();
}

/** Programmatic SDK API (docs/04 §Public API). Safe to call when the SDK is not installed. */
export const patchborn = {
  setUser,
  withInput,
  expressErrorHandler,
  shutdown,
  status,
};

export { SDK_VERSION };
