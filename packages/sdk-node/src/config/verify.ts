import { createPublicKey, verify } from "node:crypto";
import { canonicalJson, DETECTOR_IDS, type DetectorId, MODES, type Mode } from "@patchborn/shared";

/** Config as delivered by the cloud (docs/10 §SdkConfig). Validated by hand: no Zod in the SDK. */
export interface SdkConfig {
  version: number;
  appId: string;
  environmentId: string;
  modes: Record<DetectorId, Mode>;
  virtualPatches: string[];
  ssrfAllowlist: string[];
  ipHashSalt: string;
  sampleRate: number;
  probe: { enabled: boolean; nonceKeys: { kid: string; key: string }[] };
  killSwitch: boolean;
  issuedAt: string;
  expiresAt: string;
}

export interface SignedSdkConfig {
  config: SdkConfig;
  kid: string;
  signature: string;
}

/** A public key that may sign configs (two are supported for rotation). */
export interface ConfigPublicKey {
  kid: string;
  /** Raw 32-byte Ed25519 public key, base64. */
  key: string;
}

const isStr = (v: unknown, max = 256): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;
const isStrArray = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every((x) => isStr(x, 253));

/** Structural validation of a config object; returns null when anything is off. */
export function parseSdkConfig(value: unknown): SdkConfig | null {
  if (value === null || typeof value !== "object") return null;
  const c = value as Record<string, unknown>;
  const modes = c.modes as Record<string, unknown> | null;
  if (!Number.isInteger(c.version) || (c.version as number) < 0) return null;
  if (!isStr(c.appId, 64) || !isStr(c.environmentId, 64) || !isStr(c.ipHashSalt, 128)) return null;
  if (modes === null || typeof modes !== "object") return null;
  // a detector the config does not mention (an older cloud) runs in monitor; junk is rejected
  const normalized: Record<string, unknown> = {};
  for (const d of DETECTOR_IDS) {
    const m = modes[d] ?? "monitor";
    if (!(MODES as readonly unknown[]).includes(m)) return null;
    normalized[d] = m;
  }
  if (
    !isStrArray(c.virtualPatches, 10_000) ||
    !c.virtualPatches.every((f) => /^[0-9a-f]{32}$/.test(f))
  )
    return null;
  if (!isStrArray(c.ssrfAllowlist, 1_000)) return null;
  if (typeof c.sampleRate !== "number" || c.sampleRate < 0 || c.sampleRate > 1) return null;
  if (typeof c.killSwitch !== "boolean" || !isStr(c.issuedAt, 40) || !isStr(c.expiresAt, 40))
    return null;
  const probe = c.probe as { enabled?: unknown; nonceKeys?: unknown } | null;
  if (
    probe === null ||
    typeof probe !== "object" ||
    typeof probe.enabled !== "boolean" ||
    !Array.isArray(probe.nonceKeys)
  )
    return null;
  return { ...(value as SdkConfig), modes: normalized as SdkConfig["modes"] };
}

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Verifies an Ed25519-signed config (docs/04 §Config poller). Returns the config only when
 * the signature is valid for a known key id, the shape is valid and it has not expired.
 */
export function verifySignedConfig(
  signed: unknown,
  keys: readonly ConfigPublicKey[],
  now = Date.now(),
): SdkConfig | null {
  if (signed === null || typeof signed !== "object") return null;
  const s = signed as Partial<SignedSdkConfig>;
  if (!isStr(s.kid, 64) || !isStr(s.signature, 256)) return null;
  const key = keys.find((k) => k.kid === s.kid);
  if (!key) return null;
  const config = parseSdkConfig(s.config);
  if (config === null) return null;
  let ok = false;
  try {
    const pub = createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(key.key, "base64")]),
      format: "der",
      type: "spki",
    });
    // the signature covers the config exactly as sent, before defaults are filled in
    ok = verify(
      null,
      Buffer.from(canonicalJson(s.config)),
      pub,
      Buffer.from(s.signature, "base64"),
    );
  } catch {
    return null;
  }
  if (!ok) return null;
  const expires = Date.parse(config.expiresAt);
  if (!Number.isFinite(expires) || expires < now) return null;
  return config;
}
