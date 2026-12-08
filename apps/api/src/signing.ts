import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
  verify,
} from "node:crypto";
import { canonicalJson } from "@patchborn/shared";
import type { SdkConfig, SignedSdkConfig } from "@patchborn/shared/schemas";

/**
 * Signs SDK configs with Ed25519 over canonical JSON (docs/10 §SignedSdkConfig). In
 * production the private key comes from a KMS / sealed secret (docs/09); this interface lets
 * a KMS-backed signer replace the local one without touching callers.
 */
export interface ConfigSigner {
  readonly kid: string;
  sign(config: SdkConfig): Promise<SignedSdkConfig>;
}

/** Signer holding an Ed25519 private key in process memory. */
export class LocalKeySigner implements ConfigSigner {
  constructor(
    readonly kid: string,
    private readonly key: KeyObject,
  ) {
    if (key.asymmetricKeyType !== "ed25519")
      throw new TypeError("config signing key must be Ed25519");
  }

  /** From a PKCS#8 PEM, or base64 of a PKCS#8 DER. */
  static fromPem(kid: string, pemOrBase64: string): LocalKeySigner {
    const pem = pemOrBase64.includes("BEGIN")
      ? pemOrBase64
      : `-----BEGIN PRIVATE KEY-----\n${pemOrBase64}\n-----END PRIVATE KEY-----`;
    return new LocalKeySigner(kid, createPrivateKey(pem));
  }

  async sign(config: SdkConfig): Promise<SignedSdkConfig> {
    const signature = sign(null, Buffer.from(canonicalJson(config)), this.key).toString("base64");
    return { config, kid: this.kid, signature };
  }

  /** Raw 32-byte public key (base64) to embed in SDK builds. */
  publicKeyBase64(): string {
    const der = createPublicKey(this.key).export({ format: "der", type: "spki" });
    return der.subarray(der.length - 32).toString("base64");
  }
}

/** Generates a fresh Ed25519 key pair (dev and tests; production keys are created by ops). */
export function generateSigningKey(): { privatePem: string; publicKeyBase64: string } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  return { privatePem, publicKeyBase64: new LocalKeySigner("tmp", privateKey).publicKeyBase64() };
}

/** Verifies a signed config with a raw 32-byte Ed25519 public key (tests, tooling). */
export function verifySignedConfig(signed: SignedSdkConfig, publicKeyBase64: string): boolean {
  const raw = Buffer.from(publicKeyBase64, "base64");
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
  const key = createPublicKey({ key: spki, format: "der", type: "spki" });
  return verify(
    null,
    Buffer.from(canonicalJson(signed.config)),
    key,
    Buffer.from(signed.signature, "base64"),
  );
}
