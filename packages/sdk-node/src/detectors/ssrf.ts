import { isIP } from "node:net";
import { redactOperationSnippet } from "@patchborn/shared";
import type { UserInput } from "../inputs/types.js";
import { isForbiddenName, isMetadataAddress, isPrivateIp } from "../util/ip.js";
import type { CheckBudget, DetectionResult, Detector } from "./types.js";

/** An outbound request (docs/04 §Sinks). `allowlist` comes from config.ssrfAllowlist. */
export interface UrlOperation {
  kind: "url";
  url: string;
  allowlist: readonly string[];
}

/** Result of analyzing an outbound URL at request creation. */
export type UrlAnalysis =
  | { kind: "safe" }
  | { kind: "detect"; result: DetectionResult }
  /** User-influenced hostname: check resolved / connected addresses at connect time. */
  | { kind: "defer"; input: UserInput; hostname: string };

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** Hostname without IPv6 brackets, lower-cased. */
export function bareHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export function allowlisted(hostname: string, allowlist: readonly string[]): boolean {
  const h = bareHost(hostname);
  return allowlist.some((entry) => {
    const e = entry.toLowerCase();
    return e.startsWith("*.") ? h.endsWith(e.slice(1)) : h === e;
  });
}

/**
 * The input that influences the hostname, if any (docs/05 §SSRF "user-influenced"): it
 * contains the hostname, or it is a URL whose parsed hostname equals it (catches forms the
 * WHATWG parser normalizes, e.g. `http://2130706433/`). Header inputs are ignored here
 * (ADR-0009): Host/Referer/Origin normally carry the app's own domain.
 */
function influencingInput(url: URL, inputs: readonly UserInput[]): UserInput | null {
  const host = bareHost(url.hostname);
  for (const input of inputs) {
    const v = input.value;
    if (v.length < 2 || input.source === "headers") continue;
    if (v.toLowerCase().includes(host)) return input;
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
      const parsed = parse(v);
      if (parsed !== null && bareHost(parsed.hostname) === host) return input;
    }
  }
  return null;
}

/** Builds the detection for a private/metadata address reached through `input`. */
export function ssrfResult(input: UserInput, address: string, url: string): DetectionResult {
  const metadata = isMetadataAddress(address);
  return {
    detector: "ssrf",
    reason: metadata ? "SSRF_METADATA" : "SSRF_PRIVATE_IP",
    severity: metadata ? "critical" : "high",
    confidence: "high",
    input,
    operationSnippet: redactOperationSnippet(url.slice(0, 160)),
  };
}

/** Analyzes an outbound URL at request creation. Pure. */
export function analyzeUrl(op: UrlOperation, inputs: readonly UserInput[]): UrlAnalysis {
  const url = parse(op.url);
  if (url === null || !/^(?:https?|wss?):$/.test(url.protocol)) return { kind: "safe" };
  const host = bareHost(url.hostname);
  if (host === "" || allowlisted(host, op.allowlist)) return { kind: "safe" };
  const input = influencingInput(url, inputs);
  if (input === null) return { kind: "safe" };
  if (isIP(host) !== 0) {
    return isPrivateIp(host)
      ? { kind: "detect", result: ssrfResult(input, host, op.url) }
      : { kind: "safe" };
  }
  if (isForbiddenName(host)) return { kind: "detect", result: ssrfResult(input, host, op.url) };
  return { kind: "defer", input, hostname: host };
}

/**
 * SSRF detector (docs/05 §SSRF), request-creation half. Hostnames that need DNS are
 * deferred to the connect-time guard (sinks/net-guard.ts); `check` reports them as null.
 */
export const ssrfDetector: Detector<UrlOperation> = {
  id: "ssrf",
  check(
    op: UrlOperation,
    inputs: readonly UserInput[],
    _budget?: CheckBudget,
  ): DetectionResult | null {
    const a = analyzeUrl(op, inputs);
    return a.kind === "detect" ? a.result : null;
  },
};
