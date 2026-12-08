import * as nodeModule from "node:module";
import { Agent } from "./agent.js";
import { readEnv } from "./config/env.js";
import { installCjsHooks } from "./hooks/cjs.js";
import { registerLibraryPatch } from "./hooks/libraries.js";
import { CORE_PATCHES, LIBRARY_PATCHES } from "./patches.js";
import { LocalReporter } from "./reporter/local.js";
import { getState } from "./state.js";

function enableSourceMaps(agent: Agent): void {
  try {
    if (typeof process.setSourceMapsEnabled === "function") process.setSourceMapsEnabled(true);
  } catch (err) {
    agent.internalError("source maps", err);
  }
}

/**
 * Installs the SDK once per process (docs/04 §Lifecycle): kill switch check, agent, core
 * module patches, CJS library hooks, `syncBuiltinESMExports`. Returns the agent, or null
 * when disabled. Never throws: any failure leaves the app running unprotected.
 */
export function install(): Agent | null {
  const state = getState();
  if (state.installed) return state.agent;
  state.installed = true;
  const env = readEnv(process.env);
  if (env.disabled) return null;

  let agent: Agent;
  try {
    agent = new Agent(env);
  } catch {
    return null;
  }
  state.agent = agent;
  enableSourceMaps(agent);

  for (const patch of CORE_PATCHES) {
    try {
      patch.apply(agent);
    } catch (err) {
      agent.internalError(`core patch ${patch.name}`, err);
    }
  }
  try {
    nodeModule.syncBuiltinESMExports();
  } catch (err) {
    agent.internalError("syncBuiltinESMExports", err);
  }

  for (const lib of LIBRARY_PATCHES) registerLibraryPatch(lib);
  try {
    installCjsHooks(agent);
  } catch (err) {
    agent.internalError("cjs hooks", err);
  }

  try {
    if (agent.localOnly) new LocalReporter(agent).attach();
    agent.start();
  } catch (err) {
    agent.internalError("agent start", err);
  }
  agent.log.debug(`installed (instance ${agent.instanceId}, local-only: ${agent.localOnly})`);
  return agent;
}
