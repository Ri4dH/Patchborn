import { DEFAULT_ENDPOINT } from "@patchborn/shared";
import type { ConfigPublicKey } from "./verify.js";

declare const __PB_CONFIG_KEYS__: string | undefined;

/**
 * Config-signing public keys embedded at build time (docs/04, docs/09 T2): set
 * `CONFIG_PUBLIC_KEYS='[{"kid":"k1","key":"<base64>"}]'` when building the SDK for release.
 */
export function embeddedKeys(): ConfigPublicKey[] {
  try {
    const raw = typeof __PB_CONFIG_KEYS__ === "string" ? __PB_CONFIG_KEYS__ : "[]";
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as ConfigPublicKey[]).filter(
          (k) => typeof k?.kid === "string" && typeof k?.key === "string",
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * Keys trusted for an endpoint. For the default (production) endpoint only embedded keys
 * count. A self-hosted / staging endpoint may add one key via the environment (ADR-0011):
 * whoever controls the env can already replace the SDK, so this adds no new trust.
 */
export function trustedKeys(endpoint: string, envKey: string | undefined): ConfigPublicKey[] {
  const keys = embeddedKeys();
  if (endpoint !== DEFAULT_ENDPOINT && envKey) {
    const [kid, key] = envKey.includes(":") ? envKey.split(":", 2) : ["env", envKey];
    if (kid && key) keys.push({ kid, key });
  }
  return keys;
}
