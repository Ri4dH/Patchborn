import { createHmac } from "node:crypto";
import { DETECTOR_IDS, type DetectorId, type Mode } from "@patchborn/shared";
import type { AppSettings, SdkConfig } from "@patchborn/shared/schemas";

const CONFIG_TTL_MS = 7 * 24 * 3600_000;
const HOST_RE =
  /^(?:\*\.)?[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

export interface ConfigInputs {
  version: number;
  appId: string;
  environmentId: string;
  orgId: string;
  settings: AppSettings;
  virtualPatches: string[];
  globalKillSwitch: boolean;
  now: Date;
}

/** Per-org IP hash salt, derived (never stored) from a server secret (docs/10). */
export function ipHashSalt(secret: string, orgId: string): string {
  return createHmac("sha256", secret).update(`ip-salt:${orgId}`).digest("hex").slice(0, 32);
}

/**
 * Builds the declarative SDK config for an environment (docs/06 §Config generation). The
 * global kill switch forces every detector off and sets `killSwitch`.
 */
export function buildSdkConfig(input: ConfigInputs, saltSecret: string): SdkConfig {
  const off = input.globalKillSwitch;
  const modes = Object.fromEntries(
    DETECTOR_IDS.map((d) => [d, off ? "off" : input.settings.modes[d]]),
  ) as Record<DetectorId, Mode>;
  return {
    version: input.version,
    appId: input.appId,
    environmentId: input.environmentId,
    modes,
    virtualPatches: off ? [] : [...new Set(input.virtualPatches)].sort(),
    ssrfAllowlist: input.settings.ssrfAllowlist.filter((h) => HOST_RE.test(h)),
    ipHashSalt: ipHashSalt(saltSecret, input.orgId),
    sampleRate: input.settings.sampleRate,
    probe: { enabled: false, nonceKeys: [] },
    killSwitch: off,
    issuedAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + CONFIG_TTL_MS).toISOString(),
  };
}
