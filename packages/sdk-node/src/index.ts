import { DETECTOR_IDS, type DetectorId, type Mode } from "@patchborn/shared";
import type { AgentStatus } from "./agent.js";
import { getAgent } from "./state.js";
import { SDK_VERSION } from "./version.js";

export type { AgentStatus, Counters, LoadedLibrary } from "./agent.js";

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

/** Programmatic SDK API (docs/04 §Public API). */
export const patchborn = {
  /** Mode, config version, hooks and counters. Works even when the SDK is not installed. */
  status,
};

export { SDK_VERSION };
