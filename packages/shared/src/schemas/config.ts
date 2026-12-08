import { z } from "zod";
import { Fingerprint, Id, IsoDateTime, ModeRecord, NonNegativeInt } from "./common.js";

/** Hostname or "*.example.com" wildcard; no scheme, port or path. */
const AllowlistHost = z
  .string()
  .max(253)
  .regex(
    /^(?:\*\.)?[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/,
  );

/** Declarative SDK configuration (cloud → SDK). Never contains code. */
export const SdkConfig = z.object({
  version: NonNegativeInt,
  appId: Id,
  environmentId: Id,
  modes: ModeRecord,
  virtualPatches: z.array(Fingerprint).max(10_000),
  ssrfAllowlist: z.array(AllowlistHost).max(1_000),
  ipHashSalt: z.string().min(1).max(128),
  sampleRate: z.number().min(0).max(1),
  probe: z.object({
    enabled: z.boolean(),
    nonceKeys: z.array(z.object({ kid: Id, key: z.string().min(1).max(256) })).max(4),
  }),
  killSwitch: z.boolean(),
  issuedAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type SdkConfig = z.infer<typeof SdkConfig>;

/** Ed25519 signature (base64) over canonicalJson(config), with key id. */
export const SignedSdkConfig = z.object({
  config: SdkConfig,
  kid: Id,
  signature: z.base64().min(1).max(256),
});
export type SignedSdkConfig = z.infer<typeof SignedSdkConfig>;
