import { createHmac, randomBytes } from "node:crypto";
import { BRAND } from "./brand.js";

/** Self-attack ownership header (docs/08): `<runId>.<nonce>.<hex hmac>`. */
export const PROBE_HEADER = `x-${BRAND.name.toLowerCase()}-probe`;

/** Key id of the current probe key in SdkConfig.probe.nonceKeys. */
export const PROBE_KID = "p1";

/**
 * Per-environment probe key (base64, 32 bytes), derived from a server secret so the API
 * (signed config) and the worker (runner) agree without storing keys.
 */
export function deriveProbeKey(secret: string, environmentId: string, kid = PROBE_KID): string {
  return createHmac("sha256", secret).update(`probe:${environmentId}:${kid}`).digest("base64");
}

/** Header value proving a request belongs to self-attack run `runId`. */
export function signProbe(keyBase64: string, runId: string, nonce: string): string {
  const mac = createHmac("sha256", Buffer.from(keyBase64, "base64"))
    .update(`${runId}.${nonce}`)
    .digest("hex");
  return `${runId}.${nonce}.${mac}`;
}

/** Random nonce for a run (URL-safe, 22 chars). */
export function newProbeNonce(): string {
  return randomBytes(16).toString("base64url");
}
