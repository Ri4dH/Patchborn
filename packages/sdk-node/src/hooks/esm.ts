import * as nodeModule from "node:module";
import { Hook } from "import-in-the-middle";
import {
  register as registerSyncHooks,
  supportsSyncHooks,
} from "import-in-the-middle/register-hooks.mjs";
import type { Agent } from "../agent.js";
import { getState } from "../state.js";
import { hookedModuleNames, onModuleLoad } from "./libraries.js";

/**
 * Installs the ESM loader hook (import-in-the-middle), limited to the modules we patch.
 * Uses synchronous in-thread hooks when the Node version supports them, else
 * `module.register`. Must run before the app graph is linked, i.e. via `--import`.
 */
export function installEsmHooks(agent: Agent): void {
  const state = getState();
  if (state.esmHooksInstalled) return;
  state.esmHooksInstalled = true;
  const names = hookedModuleNames();
  if (names.length === 0) return;
  try {
    if (supportsSyncHooks()) {
      registerSyncHooks({ include: names });
    } else {
      nodeModule.register("import-in-the-middle/hook.mjs", import.meta.url, {
        data: { include: names },
      });
    }
    new Hook(names, (exported, name, basedir) => {
      const ns = exported as Record<string, unknown>;
      onModuleLoad(agent, ns.default ?? ns, name, basedir ?? undefined);
    });
    agent.hooks.esm = true;
  } catch (err) {
    agent.internalError("esm hooks", err);
  }
}
