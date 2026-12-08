import { Hook } from "require-in-the-middle";
import type { Agent } from "../agent.js";
import { hookedModuleNames, onModuleLoad } from "./libraries.js";

/** Installs the CommonJS hook (require-in-the-middle) for all registered library patches. */
export function installCjsHooks(agent: Agent): void {
  const names = hookedModuleNames();
  if (names.length === 0) return;
  new Hook(names, { internals: true }, (exports, name, basedir) => {
    onModuleLoad(agent, exports, name, basedir);
    return exports;
  });
  agent.hooks.cjs = true;
}
