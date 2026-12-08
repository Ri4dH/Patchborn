#!/usr/bin/env node
// Generates an Ed25519 key pair for signing SDK configs (docs/10 §SignedSdkConfig).
// Private key → CONFIG_SIGNING_KEY (KMS / sealed secret in production, docs/09).
// Public key  → CONFIG_PUBLIC_KEYS in packages/sdk-node (embedded at build time).
import { createPublicKey, generateKeyPairSync } from "node:crypto";

const { privateKey } = generateKeyPairSync("ed25519");
const der = createPublicKey(privateKey).export({ format: "der", type: "spki" });
const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
console.log(`CONFIG_SIGNING_KEY=${pkcs8}`);
console.log(
  `public key (base64, raw 32 bytes): ${der.subarray(der.length - 32).toString("base64")}`,
);
