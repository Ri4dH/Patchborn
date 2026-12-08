import type { Tx } from "../client.js";
import type { StoredEvent } from "../event-store.js";
import { projectFixAttempt } from "./fix-attempt.js";
import { projectIncident } from "./incident.js";
import { projectVirtualPatch } from "./virtual-patch.js";

/** Applies one stored event to its projection (synchronous projection, docs/06). */
export async function project(tx: Tx, e: StoredEvent, rebuilding = false): Promise<void> {
  switch (e.streamType) {
    case "incident":
      return projectIncident(tx, e);
    case "fix_attempt":
      return projectFixAttempt(tx, e);
    case "virtual_patch":
      return projectVirtualPatch(tx, e, rebuilding);
  }
}

export { bumpConfigVersion } from "./virtual-patch.js";
