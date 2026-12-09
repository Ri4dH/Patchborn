import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { newId, PROBE_HEADER } from "@patchborn/shared";
import type { ProbeSeenEvent } from "@patchborn/shared/schemas";
import type { Agent } from "./agent.js";
import type { RequestContext } from "./context/request-context.js";

export { PROBE_HEADER };

const FORMAT = /^([A-Za-z0-9_]{1,64})\.([A-Za-z0-9_-]{8,64})\.([0-9a-f]{64})$/;

/**
 * Verifies a probe header against the probe keys of the signed config. Null for a missing,
 * malformed or forged header: only someone holding a key from this environment's signed
 * config can make the SDK treat a request as self-attack traffic.
 */
export function verifyProbe(
  header: unknown,
  keys: readonly Buffer[],
): { runId: string; nonce: string } | null {
  if (typeof header !== "string" || keys.length === 0 || header.length > 200) return null;
  const m = FORMAT.exec(header);
  if (!m) return null;
  const [, runId, nonce, mac] = m as unknown as [string, string, string, string];
  const given = Buffer.from(mac, "hex");
  for (const key of keys) {
    const expected = createHmac("sha256", key).update(`${runId}.${nonce}`).digest();
    if (expected.length === given.length && timingSafeEqual(expected, given))
      return { runId, nonce };
  }
  return null;
}

/** Marks a verified probe request on its context and reports `probe_seen` once per run+nonce. */
export function attachProbe(agent: Agent, ctx: RequestContext, req: IncomingMessage): void {
  const probe = verifyProbe(req.headers?.[PROBE_HEADER], agent.config.probeKeys);
  if (!probe) return;
  ctx.probeRunId = probe.runId;
  ctx.probeNonce = probe.nonce;
  const key = `${probe.runId}.${probe.nonce}`;
  if (agent.probesSeen.has(key)) return;
  if (agent.probesSeen.size > 1_000) agent.probesSeen.clear();
  agent.probesSeen.add(key);
  const event: ProbeSeenEvent = {
    type: "probe_seen",
    id: newId("evt"),
    at: new Date().toISOString(),
    runId: probe.runId,
    nonce: probe.nonce,
  };
  agent.emitProbeSeen(event);
}
