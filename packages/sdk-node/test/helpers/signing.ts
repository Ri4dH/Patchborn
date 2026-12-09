import { createPublicKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { canonicalJson } from "@patchborn/shared";
import type { SdkConfig, SignedSdkConfig } from "../../src/config/verify.js";

/** Test Ed25519 key pair (mirrors apps/api signing). */
export function testKey(kid = "k1"): { kid: string; publicKey: string; privateKey: KeyObject } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const der = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return { kid, publicKey: der.subarray(der.length - 32).toString("base64"), privateKey };
}

export function signConfig(
  config: SdkConfig,
  key: { kid: string; privateKey: KeyObject },
): SignedSdkConfig {
  return {
    config,
    kid: key.kid,
    signature: sign(null, Buffer.from(canonicalJson(config)), key.privateKey).toString("base64"),
  };
}

export function sampleConfig(over: Partial<SdkConfig> = {}): SdkConfig {
  const now = Date.now();
  return {
    version: 3,
    appId: "app_1",
    environmentId: "env_1",
    modes: {
      sql_injection: "block",
      shell_injection: "monitor",
      path_traversal: "monitor",
      ssrf: "off",
      nosql_injection: "monitor",
      prompt_injection: "monitor",
    },
    virtualPatches: ["0123456789abcdef0123456789abcdef"],
    ssrfAllowlist: ["*.partner.com"],
    ipHashSalt: "salt-1",
    sampleRate: 0.5,
    probe: { enabled: false, nonceKeys: [] },
    killSwitch: false,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 86_400_000).toISOString(),
    ...over,
  };
}
