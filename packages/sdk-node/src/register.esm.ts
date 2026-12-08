/**
 * `import "@patchborn/node/register"` / `node --import @patchborn/node/register`.
 * Installs the SDK, then the ESM loader hook for libraries imported with `import`.
 */
import { installEsmHooks } from "./hooks/esm.js";
import { install } from "./install.js";

const agent = install();
if (agent) installEsmHooks(agent);
