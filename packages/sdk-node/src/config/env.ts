import { ENV_VARS, MODES, type Mode } from "@patchborn/shared";

/** Settings read from environment variables at register time (docs/04 §Environment). */
export interface EnvSettings {
  token: string | null;
  /**
   * Your instance's API URL. No default: a token alone must never send detections to a host
   * the operator did not name (a placeholder domain could be registered by anyone).
   */
  endpoint: string | null;
  modeOverride: Mode | null;
  gitShaOverride: string | null;
  debug: boolean;
  disabled: boolean;
}

function flag(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function nonEmpty(value: string | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

/** Parses SDK settings from an environment object. Never throws. */
export function readEnv(env: NodeJS.ProcessEnv): EnvSettings {
  const mode = nonEmpty(env[ENV_VARS.mode])?.toLowerCase() ?? null;
  return {
    token: nonEmpty(env[ENV_VARS.token]),
    endpoint: nonEmpty(env[ENV_VARS.endpoint])?.replace(/\/+$/, "") ?? null,
    modeOverride:
      mode !== null && (MODES as readonly string[]).includes(mode) ? (mode as Mode) : null,
    gitShaOverride: nonEmpty(env[ENV_VARS.gitSha]),
    debug: flag(env[ENV_VARS.debug]),
    disabled: flag(env[ENV_VARS.disable]),
  };
}
