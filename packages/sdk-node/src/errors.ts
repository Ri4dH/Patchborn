import { BRAND, type DetectorId } from "@patchborn/shared";

/** Error code of a blocked operation; use it instead of `instanceof` across SDK copies. */
export const BLOCKED_CODE = `${BRAND.envPrefix}BLOCKED` as const;

/**
 * Thrown (or passed to the callback / rejected) instead of running a dangerous operation
 * in block mode (docs/04 §Blocking UX).
 */
export class PatchbornBlockedError extends Error {
  override readonly name = "PatchbornBlockedError";
  readonly code = BLOCKED_CODE;

  constructor(
    readonly detector: DetectorId,
    /** Fingerprint of the incident; lets developers find it in the dashboard. */
    readonly incidentHint: string,
    /** Id of the detection event (shown as `requestId` by the Express error handler). */
    readonly eventId: string,
  ) {
    super(`Request blocked by ${BRAND.name} (${detector})`);
  }
}

/** True for a blocked-operation error from any copy of the SDK (CJS or ESM). */
export function isPatchbornBlockedError(err: unknown): err is PatchbornBlockedError {
  return err instanceof Error && (err as { code?: unknown }).code === BLOCKED_CODE;
}

/**
 * Finds a blocked-operation error in `err` or its `cause` chain (e.g. `fetch` rejects with
 * `TypeError("fetch failed", { cause })` when the connect-time guard blocks).
 */
export function findBlockedError(err: unknown): PatchbornBlockedError | null {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if (isPatchbornBlockedError(current)) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}
