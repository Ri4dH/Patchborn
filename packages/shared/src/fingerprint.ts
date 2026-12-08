import { createHash } from "node:crypto";

/** Inputs to {@link computeFingerprint}. Missing parts are hashed as "-". */
export interface FingerprintInput {
  detector: string;
  sink: string;
  appFrameFile: string | null | undefined;
  appFrameFunction: string | null | undefined;
  /** Route key in the form "METHOD template" (see {@link routeKey}), or null if unknown. */
  routeTemplate: string | null | undefined;
}

/**
 * Incident fingerprint, computed identically in the SDK and the cloud (docs/04, docs/10):
 * sha256 of the pipe-joined parts, first 32 hex chars. Line numbers are deliberately
 * excluded so the fingerprint survives unrelated edits.
 */
export function computeFingerprint(input: FingerprintInput): string {
  const material = [
    input.detector,
    input.sink,
    input.appFrameFile ?? "-",
    input.appFrameFunction ?? "-",
    input.routeTemplate ?? "-",
  ].join("|");
  return createHash("sha256").update(material, "utf8").digest("hex").slice(0, 32);
}

/** Builds the route part of the fingerprint: "GET /api/users/:id" (ADR-0002). */
export function routeKey(method: string, template: string | null): string | null {
  return template === null ? null : `${method.toUpperCase()} ${template}`;
}
