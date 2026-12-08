import { createRequire } from "node:module";
import type { DetectorId, Mode } from "@patchborn/shared";
import type { DetectionEvent } from "@patchborn/shared/schemas";
import type { Agent } from "../../src/agent.js";
import { install } from "../../src/install.js";

/** CommonJS require for loading drivers after the SDK hooks are installed. */
export const requireCjs = createRequire(import.meta.url);

/** Installs the SDK in-process and collects detection events. */
export function installForTest(): { agent: Agent; events: DetectionEvent[] } {
  const agent = install();
  if (!agent) throw new Error("SDK not installed (kill switch set?)");
  const events: DetectionEvent[] = [];
  agent.onDetection((e) => events.push(e));
  return { agent, events };
}

/** Sets every detector to `mode`. */
export function setMode(agent: Agent, mode: Mode): void {
  const modes = { ...agent.config.modes };
  for (const k of Object.keys(modes) as DetectorId[]) modes[k] = mode;
  agent.config = { ...agent.config, modes };
}
