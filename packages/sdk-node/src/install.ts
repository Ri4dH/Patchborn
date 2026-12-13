import * as nodeModule from "node:module";
import { BRAND, ENV_VARS } from "@patchborn/shared";
import { Agent } from "./agent.js";
import { ConfigCache } from "./config/cache.js";
import { readEnv } from "./config/env.js";
import { ConfigPoller } from "./config/poller.js";
import { trustedKeys } from "./config/public-keys.js";
import { installCjsHooks } from "./hooks/cjs.js";
import { registerLibraryPatch } from "./hooks/libraries.js";
import { CORE_PATCHES, LIBRARY_PATCHES } from "./patches.js";
import { LocalReporter } from "./reporter/local.js";
import { Reporter } from "./reporter/reporter.js";
import { HttpTransport } from "./reporter/transport.js";
import { platformWaitUntil } from "./sources/next.js";
import { getState } from "./state.js";
import { SDK_VERSION } from "./version.js";

function enableSourceMaps(agent: Agent): void {
  try {
    if (typeof process.setSourceMapsEnabled === "function") process.setSourceMapsEnabled(true);
  } catch (err) {
    agent.internalError("source maps", err);
  }
}

/** Reporter + config poller against the cloud (docs/04 §Reporter, §Config poller). */
function connectCloud(agent: Agent, token: string, endpoint: string): void {
  const transport = new HttpTransport(endpoint, token, `${BRAND.npmScope}/node@${SDK_VERSION}`);
  const reporter = new Reporter(agent, transport);
  agent.probeListener = (e) => reporter.enqueueUrgent(e);
  agent.onDetection((e) => {
    reporter.enqueue(e);
    // serverless (Next.js / Vercel): keep the function alive until the event is sent
    const waitUntil = platformWaitUntil();
    if (waitUntil) waitUntil(reporter.flush());
  });
  const poller = new ConfigPoller(
    agent,
    transport,
    trustedKeys(endpoint, process.env[ENV_VARS.configPublicKey]),
    new ConfigCache(token),
  );
  poller.loadCached();
  reporter.start();
  poller.start();
  agent.onShutdown(() => reporter.drain(2000));
  agent.routeDiscovery = true;
  // best-effort flush when the event loop empties (no SIGTERM handler: it would change the
  // app's signal behavior; apps call patchborn.shutdown() for graceful shutdown)
  let flushed = false;
  process.on("beforeExit", () => {
    if (flushed || reporter.pending === 0) return;
    flushed = true;
    void reporter.drain(2000);
  });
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
    if (env.token !== null && env.endpoint === null)
      agent.log.warn(
        `${ENV_VARS.token} is set but ${ENV_VARS.endpoint} is not: running local-only. Set ${ENV_VARS.endpoint} to your Patchborn API URL.`,
      );
    if (env.token === null || env.endpoint === null) new LocalReporter(agent).attach();
    else connectCloud(agent, env.token, env.endpoint);
    agent.start();
  } catch (err) {
    agent.internalError("agent start", err);
  }
  agent.log.debug(`installed (instance ${agent.instanceId}, local-only: ${agent.localOnly})`);
  return agent;
}
